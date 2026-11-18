//! Save as PDF. The note is rendered as a small web page in a hidden window and printed
//! to a PDF file by the system's own web engine (WebView2 on Windows, WebKit on macOS),
//! so every language, highlight and picture comes out exactly as on screen.

use std::collections::HashMap;
use std::sync::mpsc;
use std::sync::Mutex;
use std::time::Duration;

use tauri::http::Response;
use tauri::webview::PageLoadEvent;
use tauri::{AppHandle, Manager, UriSchemeContext, WebviewUrl, WebviewWindowBuilder, Wry};

/// The custom URL scheme the print window loads its page from.
pub const SCHEME: &str = "pinprint";

/// Pages waiting to be printed, by id.
#[derive(Default)]
pub struct PrintPages(Mutex<HashMap<String, String>>);

/// Serves `pinprint://localhost/<id>` from [`PrintPages`].
pub fn serve(ctx: UriSchemeContext<'_, Wry>, request: tauri::http::Request<Vec<u8>>) -> Response<Vec<u8>> {
    let id = request.uri().path().trim_start_matches('/').to_string();
    let html = ctx
        .app_handle()
        .state::<PrintPages>()
        .0
        .lock()
        .ok()
        .and_then(|pages| pages.get(&id).cloned());
    match html {
        Some(html) => Response::builder()
            .header("Content-Type", "text/html; charset=utf-8")
            .body(html.into_bytes())
            .unwrap_or_default(),
        None => Response::builder().status(404).body(Vec::new()).unwrap_or_default(),
    }
}

type Done = mpsc::Sender<Result<(), String>>;

// A4 in points, 15 mm margins, content drawn at 0.75 pt per CSS px (96 dpi, like Chrome).
const A4_W: f64 = 595.28;
const A4_H: f64 = 841.89;
const MARGIN: f64 = 42.52;
const SCALE: f64 = 0.75;
const CONTENT_W_PX: f64 = (A4_W - 2.0 * MARGIN) / SCALE; // ≈ 680
#[allow(dead_code)]
const SLICE_PX: u32 = ((A4_H - 2.0 * MARGIN) / SCALE) as u32; // ≈ 1009

/// Write `html` to `path` as a PDF (A4, 15 mm margins, backgrounds kept).
pub async fn export(app: AppHandle, path: String, html: String) -> Result<(), String> {
    let id = uuid::Uuid::new_v4().simple().to_string();
    app.state::<PrintPages>()
        .0
        .lock()
        .map_err(|e| e.to_string())?
        .insert(id.clone(), html);

    // On macOS the page lays itself out in A4-sized slices (`?paged=<slice height>`),
    // see `print` below; WebView2 paginates on its own.
    let url = if cfg!(windows) {
        format!("http://{SCHEME}.localhost/{id}")
    } else {
        format!("{SCHEME}://localhost/{id}?paged={SLICE_PX}")
    };
    let url: tauri::Url = url.parse().map_err(|e| format!("{e}"))?;

    let (tx, rx) = mpsc::channel::<Result<(), String>>();
    let target = path.clone();
    let started = std::sync::atomic::AtomicBool::new(false);
    let window = WebviewWindowBuilder::new(&app, format!("print-{id}"), WebviewUrl::CustomProtocol(url))
        .title("Pin Notes PDF")
        // Never shown. Windows: A4 at 96 dpi. macOS: the printable width of A4 (see `print`).
        .inner_size(if cfg!(windows) { 794.0 } else { CONTENT_W_PX }, 1123.0)
        .visible(false)
        .focused(false)
        .skip_taskbar(true)
        .decorations(false)
        .on_page_load(move |webview, payload| {
            if payload.event() == PageLoadEvent::Finished
                && !started.swap(true, std::sync::atomic::Ordering::SeqCst)
            {
                print(&webview, target.clone(), tx.clone());
            }
        })
        .build()
        .map_err(|e| e.to_string());

    let result = match window {
        Ok(window) => {
            let result = tauri::async_runtime::spawn_blocking(move || {
                rx.recv_timeout(Duration::from_secs(60))
                    .unwrap_or_else(|_| Err("The PDF took too long to make".into()))
            })
            .await
            .unwrap_or_else(|e| Err(e.to_string()));
            let _ = window.destroy();
            result
        }
        Err(e) => Err(e),
    };

    if let Ok(mut pages) = app.state::<PrintPages>().0.lock() {
        pages.remove(&id);
    }
    if result.is_ok() && !std::path::Path::new(&path).exists() {
        return Err("The PDF was not written".into());
    }
    result
}

#[cfg(windows)]
fn print(webview: &tauri::WebviewWindow, path: String, done: Done) {
    let failed = done.clone();
    let res = webview.with_webview(move |pv| unsafe {
        use webview2_com::Microsoft::Web::WebView2::Win32::{
            ICoreWebView2Environment6, ICoreWebView2PrintSettings, ICoreWebView2_7,
            COREWEBVIEW2_PRINT_ORIENTATION_PORTRAIT,
        };
        use webview2_com::PrintToPdfCompletedHandler;
        use windows::core::{Interface, HSTRING};

        let run = || -> windows::core::Result<()> {
            let core = pv.controller().CoreWebView2()?;
            let core7: ICoreWebView2_7 = core.cast()?;
            // A4, 15 mm margins (inches), with backgrounds so highlights and colours print.
            let settings: Option<ICoreWebView2PrintSettings> = pv
                .environment()
                .cast::<ICoreWebView2Environment6>()
                .and_then(|env| env.CreatePrintSettings())
                .ok();
            if let Some(s) = &settings {
                let _ = s.SetOrientation(COREWEBVIEW2_PRINT_ORIENTATION_PORTRAIT);
                let _ = s.SetPageWidth(8.27);
                let _ = s.SetPageHeight(11.69);
                for m in [0.59] {
                    let _ = s.SetMarginTop(m);
                    let _ = s.SetMarginBottom(m);
                    let _ = s.SetMarginLeft(m);
                    let _ = s.SetMarginRight(m);
                }
                let _ = s.SetShouldPrintBackgrounds(true);
                let _ = s.SetShouldPrintHeaderAndFooter(false);
            }
            let handler = PrintToPdfCompletedHandler::create(Box::new(move |hr, ok| {
                let _ = done.send(match hr {
                    Ok(()) if ok => Ok(()),
                    Ok(()) => Err("Could not write the PDF".into()),
                    Err(e) => Err(e.message().to_string()),
                });
                Ok(())
            }));
            core7.PrintToPdf(&HSTRING::from(path.as_str()), settings.as_ref(), &handler)
        };
        if let Err(e) = run() {
            let _ = failed.send(Err(e.message().to_string()));
        }
    });
    if let Err(e) = res {
        eprintln!("[Pin Notes] PDF: {e}");
    }
}

#[cfg(target_os = "macos")]
fn print(webview: &tauri::WebviewWindow, path: String, done: Done) {
    // WebKit's own print operation never finishes for an off-screen view, so: let the
    // page move blocks off page boundaries (it was loaded with `?paged`), take one exact
    // PDF of the whole page, then cut it into A4 pages with Core Graphics.
    let webview = webview.clone();
    std::thread::spawn(move || {
        // Give pictures a moment to be measured and the page script to run.
        std::thread::sleep(Duration::from_millis(300));
        let failed = done.clone();
        let res = webview.with_webview(move |pv| unsafe {
            use objc2_foundation::{NSData, NSError};
            use objc2_web_kit::WKWebView;

            let wk: &WKWebView = &*(pv.inner() as *const WKWebView);
            let handler = block2::RcBlock::new(move |data: *mut NSData, err: *mut NSError| {
                let result = match data.as_ref() {
                    Some(data) if err.is_null() => paginate(data.to_vec().as_slice(), &path),
                    _ => Err("WebKit could not make the PDF".to_string()),
                };
                let _ = done.send(result);
            });
            wk.createPDFWithConfiguration_completionHandler(None, &handler);
        });
        if let Err(e) = res {
            let _ = failed.send(Err(e.to_string()));
        }
    });
}

/// Cut one tall PDF page into A4 pages (15 mm margins) and write them to `path`.
#[cfg(target_os = "macos")]
fn paginate(pdf: &[u8], path: &str) -> Result<(), String> {
    use objc2_core_foundation::{CFData, CFRetained, CFURL, CGPoint, CGRect, CGSize};
    use objc2_core_graphics::{
        CGContext, CGDataProvider, CGPDFBox, CGPDFContextClose, CGPDFContextCreateWithURL, CGPDFDocument, CGPDFPage,
    };

    let data = CFData::from_bytes(pdf);
    let provider = CGDataProvider::with_cf_data(Some(&data)).ok_or("Bad PDF data")?;
    let doc = CGPDFDocument::with_provider(Some(&provider)).ok_or("Bad PDF")?;
    let page: CFRetained<CGPDFPage> = CGPDFDocument::page(Some(&doc), 1).ok_or("Empty PDF")?;
    let src = CGPDFPage::box_rect(Some(&page), CGPDFBox::MediaBox);
    let (src_w, src_h) = (src.size.width, src.size.height);
    let slice = SLICE_PX as f64;
    let pages = ((src_h / slice).ceil() as usize).max(1);

    let url = CFURL::from_file_path(path).ok_or("Bad file path")?;
    let a4 = CGRect::new(CGPoint::new(0.0, 0.0), CGSize::new(A4_W, A4_H));
    let ctx = unsafe { CGPDFContextCreateWithURL(Some(&url), &a4, None) }.ok_or("Could not create the PDF file")?;
    let scale = (A4_W - 2.0 * MARGIN) / src_w;
    for i in 0..pages {
        // Slice i, counted from the top; PDF y runs upwards.
        let bottom = (src_h - (i as f64 + 1.0) * slice).max(0.0) + src.origin.y;
        let height = (src_h - i as f64 * slice).min(slice);
        let top_of_slice = src.origin.y + src_h - i as f64 * slice;
        unsafe { CGContext::begin_page(Some(&ctx), &a4) };
        CGContext::save_g_state(Some(&ctx));
        // Put the top of the slice at the top margin.
        CGContext::translate_ctm(Some(&ctx), MARGIN, A4_H - MARGIN);
        CGContext::scale_ctm(Some(&ctx), scale, scale);
        CGContext::translate_ctm(Some(&ctx), -src.origin.x, -top_of_slice);
        CGContext::clip_to_rect(
            Some(&ctx),
            CGRect::new(CGPoint::new(src.origin.x, bottom), CGSize::new(src_w, height)),
        );
        CGContext::draw_pdf_page(Some(&ctx), Some(&page));
        CGContext::restore_g_state(Some(&ctx));
        CGContext::end_page(Some(&ctx));
    }
    CGPDFContextClose(Some(&ctx));
    Ok(())
}

#[cfg(not(any(windows, target_os = "macos")))]
fn print(_webview: &tauri::WebviewWindow, _path: String, done: Done) {
    let _ = done.send(Err("PDF export is not available on this system".into()));
}
