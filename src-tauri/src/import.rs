//! Open a file as a note (notes list → Open file). Files Pin Notes saved carry the
//! original note inside them, so they come back exactly; other files are converted.
//!
//! * `.md` / `.markdown` / `.txt` — read as is (front-matter dropped, pictures next to
//!   the file copied in).
//! * `.html` / `.htm` — the embedded note if there is one, else the page is handed to the
//!   frontend to convert.
//! * `.pdf` — the embedded note if there is one, else the PDF's text.
//! * `.docx` — handed to the frontend (src/editor/importNote.ts) to convert.

use std::path::Path;

use base64::Engine;
use lopdf::{Dictionary, Document, Object, StringFormat};
use serde::Serialize;

use crate::storage::{image_name, NotesStorage};

/// Key under which a saved PDF keeps the original note (in the PDF's Info dictionary).
const PDF_KEY: &[u8] = b"PinNotesSource";
/// The `<script>` a saved web page keeps the original note in (as a JSON string).
const HTML_MARKER: &str = r#"<script type="application/x-pinnotes" id="pinnotes-source">"#;
const MAX_FILE: u64 = 60 * 1024 * 1024;

#[derive(Serialize, Debug, PartialEq)]
pub struct Imported {
    /// "markdown" (ready to use), "html" or "docx" (the frontend converts these).
    pub kind: &'static str,
    pub text: String,
    /// File contents for "docx", base64.
    pub data: String,
}

impl Imported {
    fn markdown(text: String) -> Self {
        Self { kind: "markdown", text, data: String::new() }
    }
}

pub fn import_file(storage: &NotesStorage, path: &Path) -> Result<Imported, String> {
    let size = std::fs::metadata(path).map_err(|e| e.to_string())?.len();
    if size > MAX_FILE {
        return Err("This file is too big to open as a note".into());
    }
    let ext = path.extension().and_then(|e| e.to_str()).unwrap_or("").to_ascii_lowercase();
    let dir = path.parent().unwrap_or(Path::new("."));
    match ext.as_str() {
        "md" | "markdown" => {
            let text = read_text(path)?;
            let body = crate::sync::template_body(&text);
            Ok(Imported::markdown(store_pictures(storage, &body, Some(dir))))
        }
        "txt" | "text" => Ok(Imported::markdown(read_text(path)?.replace("\r\n", "\n"))),
        "html" | "htm" => {
            let html = read_text(path)?;
            match embedded_html_note(&html) {
                Some(md) => Ok(Imported::markdown(store_pictures(storage, &md, None))),
                None => Ok(Imported { kind: "html", text: html, data: String::new() }),
            }
        }
        "pdf" => {
            let doc = Document::load(path).map_err(|_| "This PDF could not be read".to_string())?;
            if let Some(md) = embedded_pdf_note(&doc) {
                return Ok(Imported::markdown(store_pictures(storage, &md, None)));
            }
            let pages: Vec<u32> = doc.get_pages().keys().copied().collect();
            let text = doc.extract_text(&pages).unwrap_or_default();
            let text = tidy_pdf_text(&text);
            if text.trim().is_empty() {
                return Err("This PDF has no text to open (it may be a scanned picture)".into());
            }
            Ok(Imported::markdown(text))
        }
        "docx" => {
            let bytes = std::fs::read(path).map_err(|e| e.to_string())?;
            Ok(Imported {
                kind: "docx",
                text: String::new(),
                data: base64::engine::general_purpose::STANDARD.encode(bytes),
            })
        }
        _ => Err("Pin Notes can open .pdf, .docx, .html, .md and .txt files".into()),
    }
}

fn read_text(path: &Path) -> Result<String, String> {
    let bytes = std::fs::read(path).map_err(|e| e.to_string())?;
    let text = String::from_utf8_lossy(&bytes);
    Ok(text.trim_start_matches('\u{feff}').to_string())
}

/// The note a Pin Notes web page carries, if any.
pub fn embedded_html_note(html: &str) -> Option<String> {
    let start = html.find(HTML_MARKER)? + HTML_MARKER.len();
    let end = start + html[start..].find("</script>")?;
    serde_json::from_str::<String>(html[start..end].trim()).ok()
}

/// The note a Pin Notes PDF carries, if any.
fn embedded_pdf_note(doc: &Document) -> Option<String> {
    let info = match doc.trailer.get(b"Info").ok()? {
        Object::Reference(id) => doc.get_dictionary(*id).ok()?,
        Object::Dictionary(d) => d,
        _ => return None,
    };
    match info.get(PDF_KEY).ok()? {
        Object::String(bytes, _) => String::from_utf8(bytes.clone()).ok(),
        _ => None,
    }
}

/// Keep the original note inside a saved PDF so "Open file" can bring it back exactly.
pub fn embed_in_pdf(path: &Path, note: &str) -> Result<(), String> {
    let mut doc = Document::load(path).map_err(|e| e.to_string())?;
    let value = Object::String(note.as_bytes().to_vec(), StringFormat::Hexadecimal);
    let info_ref = match doc.trailer.get(b"Info") {
        Ok(Object::Reference(id)) => Some(*id),
        _ => None,
    };
    match info_ref.and_then(|id| doc.get_object_mut(id).ok()).and_then(|o| o.as_dict_mut().ok()) {
        Some(info) => info.set(PDF_KEY, value),
        None => {
            let mut info = Dictionary::new();
            info.set("Creator", Object::string_literal("Pin Notes"));
            info.set(PDF_KEY, value);
            let id = doc.add_object(info);
            doc.trailer.set("Info", Object::Reference(id));
        }
    }
    doc.compress();
    doc.save(path).map(|_| ()).map_err(|e| e.to_string())
}

/// PDF text comes out with stray spaces and page breaks; keep it readable.
fn tidy_pdf_text(text: &str) -> String {
    let mut out = String::new();
    let mut blank = 0;
    for line in text.lines() {
        let line = line.trim_end();
        if line.trim().is_empty() {
            blank += 1;
            if blank > 1 {
                continue;
            }
        } else {
            blank = 0;
        }
        out.push_str(line);
        out.push('\n');
    }
    out.trim().to_string()
}

/// Put every picture the note points at (data: URLs, or files next to an opened `.md`)
/// into the notes' images folder and point the note at the copies.
pub fn store_pictures(storage: &NotesStorage, md: &str, dir: Option<&Path>) -> String {
    let mut out = String::with_capacity(md.len());
    let mut rest = md;
    while let Some(start) = rest.find("![") {
        let Some(mid) = rest[start..].find("](").map(|i| start + i) else { break };
        let Some(end) = rest[mid + 2..].find(')').map(|i| mid + 2 + i) else { break };
        let target = &rest[mid + 2..end];
        out.push_str(&rest[..mid + 2]);
        out.push_str(&store_picture(storage, target, dir).unwrap_or_else(|| target.to_string()));
        out.push(')');
        rest = &rest[end + 1..];
    }
    out.push_str(rest);
    out
}

fn store_picture(storage: &NotesStorage, target: &str, dir: Option<&Path>) -> Option<String> {
    if let Some(data) = target.strip_prefix("data:image/") {
        let (kind, b64) = data.split_once(";base64,")?;
        let bytes = base64::engine::general_purpose::STANDARD.decode(b64.trim()).ok()?;
        return storage.save_image(&bytes, &kind.replace("jpeg", "jpg")).ok();
    }
    if target.contains("://") {
        return None; // web pictures stay links
    }
    // Already one of ours (same machine)? Keep it.
    if image_name(target).is_some() && storage.images_dir().join(&target[7..]).exists() {
        return None;
    }
    let dir = dir?;
    let rel = target.replace("%20", " ");
    let file = dir.join(&rel);
    // Only pictures, and only below the opened file's folder.
    let ext = file.extension()?.to_str()?.to_ascii_lowercase();
    if !matches!(ext.as_str(), "png" | "jpg" | "jpeg" | "gif" | "webp" | "bmp") || rel.split(['/', '\\']).any(|p| p == "..") {
        return None;
    }
    let bytes = std::fs::read(file).ok()?;
    storage.save_image(&bytes, &ext).ok()
}

#[cfg(test)]
mod tests {
    use super::*;
    use lopdf::dictionary;

    fn temp_storage(name: &str) -> (NotesStorage, std::path::PathBuf) {
        let dir = std::env::temp_dir().join(format!("pinnotes-import-{name}-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        (NotesStorage::at(dir.join("data").join("notes.json")), dir)
    }

    const PNG: &[u8] = &[0x89, b'P', b'N', b'G', 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3];

    #[test]
    fn markdown_with_a_pictures_folder_comes_in() {
        let (storage, dir) = temp_storage("md");
        std::fs::create_dir_all(dir.join("Trip-images")).unwrap();
        std::fs::write(dir.join("Trip-images/a b.png"), PNG).unwrap();
        std::fs::write(dir.join("Trip.md"), "---\ntags: x\n---\n# Trip\n![](Trip-images/a%20b.png)\n![](../secret.png)\n").unwrap();
        let got = import_file(&storage, &dir.join("Trip.md")).unwrap();
        assert_eq!(got.kind, "markdown");
        assert!(got.text.starts_with("# Trip\n![](images/"), "{}", got.text);
        assert!(got.text.contains("![](../secret.png)"));
        let stored = storage.images_dir().read_dir().unwrap().count();
        assert_eq!(stored, 1);
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn saved_web_page_brings_the_note_back() {
        let (storage, dir) = temp_storage("html");
        let note = format!("# Hi\n- [x] done\n![](data:image/png;base64,{})", base64::engine::general_purpose::STANDARD.encode(PNG));
        let html = format!("<html><body><p>x</p>{HTML_MARKER}{}</script></body></html>", serde_json::to_string(&note).unwrap().replace('<', "\\u003c"));
        std::fs::write(dir.join("n.html"), html).unwrap();
        let got = import_file(&storage, &dir.join("n.html")).unwrap();
        assert!(got.text.starts_with("# Hi\n- [x] done\n![](images/"), "{}", got.text);
        std::fs::write(dir.join("other.html"), "<h1>Other</h1>").unwrap();
        assert_eq!(import_file(&storage, &dir.join("other.html")).unwrap().kind, "html");
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn saved_pdf_keeps_the_note_and_other_pdfs_give_their_text() {
        let (storage, dir) = temp_storage("pdf");
        // A minimal one-page PDF with "Hello PDF" on it.
        let mut doc = Document::with_version("1.5");
        let pages_id = doc.new_object_id();
        let font_id = doc.add_object(dictionary! { "Type" => "Font", "Subtype" => "Type1", "BaseFont" => "Helvetica" });
        let content = lopdf::content::Content {
            operations: vec![
                lopdf::content::Operation::new("BT", vec![]),
                lopdf::content::Operation::new("Tf", vec!["F1".into(), 24.into()]),
                lopdf::content::Operation::new("Td", vec![100.into(), 600.into()]),
                lopdf::content::Operation::new("Tj", vec![Object::string_literal("Hello PDF")]),
                lopdf::content::Operation::new("ET", vec![]),
            ],
        };
        let content_id = doc.add_object(lopdf::Stream::new(Dictionary::new(), content.encode().unwrap()));
        let page_id = doc.add_object(dictionary! {
            "Type" => "Page", "Parent" => pages_id, "Contents" => content_id,
            "Resources" => dictionary! { "Font" => dictionary! { "F1" => font_id } },
            "MediaBox" => vec![0.into(), 0.into(), 595.into(), 842.into()],
        });
        doc.objects.insert(pages_id, Object::Dictionary(dictionary! { "Type" => "Pages", "Kids" => vec![page_id.into()], "Count" => 1 }));
        let catalog_id = doc.add_object(dictionary! { "Type" => "Catalog", "Pages" => pages_id });
        doc.trailer.set("Root", catalog_id);
        let plain = dir.join("plain.pdf");
        doc.save(&plain).unwrap();

        let got = import_file(&storage, &plain).unwrap();
        assert!(got.text.contains("Hello PDF"), "{:?}", got.text);

        let ours = dir.join("ours.pdf");
        std::fs::copy(&plain, &ours).unwrap();
        embed_in_pdf(&ours, "# Trip 中文\n==hi==").unwrap();
        assert_eq!(import_file(&storage, &ours).unwrap().text, "# Trip 中文\n==hi==");
        let _ = std::fs::remove_dir_all(dir);
    }
}
