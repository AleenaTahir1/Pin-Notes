import { useSyncExternalStore } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';

export type Language = 'zh' | 'en';

const STORAGE_KEY = 'pinnotes-language';

const zhMessages = {
  'app.name': '便笺',
  'app.noteTitle': '便笺',
  'app.listTitle': '便笺',

  'language.switchToEn': '切换到英文',
  'language.switchToZh': '切换到中文',
  'language.button': '中',

  'notesList.title': '便笺',
  'notesList.justNow': '刚刚',
  'notesList.minutesAgo': '{count} 分钟前',
  'notesList.hoursAgo': '{count} 小时前',
  'notesList.daysAgo': '{count} 天前',
  'notesList.emptyNote': '空白便笺',
  'notesList.image': '[图片]',
  'notesList.switchToLight': '切换到浅色模式',
  'notesList.switchToDark': '切换到深色模式',
  'notesList.newNoteTitle': '新建便笺 / 从模板创建',
  'notesList.blankNote': '空白便笺',
  'notesList.templates': '模板',
  'notesList.fromVault': '来自你的备份文件夹',
  'notesList.vaultHintStart': '将 ',
  'notesList.vaultHintMiddle': ' 文件放入备份文件夹中的 ',
  'notesList.vaultHintEnd': ' 文件夹，即可在此使用自定义模板。',
  'notesList.connectVaultCta': '选择备份文件夹以使用自定义模板 →',
  'backup.title': '备份便笺',
  'backup.folder': '文件夹',
  'backup.saveAs': '文件类型',
  'backup.type.md': 'Markdown',
  'backup.type.pdf': 'PDF',
  'backup.type.docx': 'Word',
  'backup.type.txt': '纯文本',
  'backup.type.html': '网页',
  'backup.hintSync': '在其他应用中的修改会同步回来',
  'backup.hintCopy': '仅为副本，修改不会同步回来',
  'backup.saving': '正在将便笺保存为 {type}',
  'backup.left': '还剩 {count} 条',
  'backup.someFailed': '有 {count} 条未能保存，一分钟后重试。',
  'backup.choose': '选择文件夹',
  'backup.on': '已备份到 {folder}',
  'backup.onTitle': '备份已开启',
  'backup.show': '打开',
  'backup.change': '更换',
  'backup.stop': '停止备份',
  'backup.missing': '找不到备份文件夹',
  'backup.missingText': '便笺仍安全保存在应用中',
  'backup.failed': 'Pin Notes 无法保存到该文件夹，请换一个。',
  'backup.doneOne': '已备份 1 条便笺',
  'backup.doneOther': '已备份 {count} 条便笺',
  'backup.stopped': '备份已关闭，文件仍保留在文件夹中',
  'backup.busyTitle': '这个文件夹已有内容',
  'backup.busyOne': '其中已有 1 个其他文本文件，它也会变成便笺。',
  'backup.busyOther': '其中已有 {count} 个其他文本文件，它们也会变成便笺。',
  'backup.makeFolder': '在其中新建文件夹',
  'backup.useAnyway': '仍然使用',
  'backup.back': '返回',
  'notesList.minimize': '最小化',
  'notesList.close': '关闭',
  'notesList.searchPlaceholder': '搜索便笺……',
  'notesList.clearSearch': '清除搜索',
  'notesList.noNotes': '还没有便笺',
  'notesList.unpin': '取消置顶',
  'notesList.pin': '置顶便笺',
  'notesList.pinned': '已置顶',
  'notesList.delete': '删除',
  'notesList.deleted': '便笺已删除',
  'notesList.undo': '撤销',
  'notesList.newNote': '新建便笺',
  'notesList.noMatchesFor': '没有找到“{query}”',
  'notesList.rename': '重命名',
  'notesList.renamePlaceholder': '便笺标题',
  'notesList.openFile': '打开文件为便笺（PDF、Word、网页、Markdown、文本）',
  'notesList.openFailed': '无法打开这个文件',

  'note.notFound': '未找到便笺',
  'note.allNotes': '所有便笺',
  'note.changeColor': '更改颜色',
  'note.font': '字体：{name}',
  'note.smallerText': '缩小文字',
  'note.largerText': '放大文字',
  'note.switchToEdit': '切换到编辑模式',
  'note.previewRendered': '预览渲染后的便笺',
  'note.edit': '编辑',
  'note.preview': '预览',
  'note.minimize': '最小化',
  'note.closeEsc': '关闭（Esc）',
  'note.hide': '隐藏（点击菜单栏或托盘中的图标即可恢复）',
  'note.find': '在便笺中查找',
  'note.more': '更多：另存为、文字大小',
  'more.saveAs': '另存为',
  'more.pdf': 'PDF 文档',
  'more.docx': 'Word 文档',
  'more.html': '网页',
  'more.md': 'Markdown',
  'more.txt': '纯文本',
  'more.textSize': '文字大小',
  'remind.title': '提醒我',
  'remind.hour': '1 小时后',
  'remind.evening': '今天傍晚',
  'remind.tomorrow': '明天',
  'remind.pick': '选择日期和时间',
  'remind.set': '设置',
  'remind.remove': '取消',
  'remind.today': '今天',
  'remind.tomorrowShort': '明天',
  'remind.setFor': '将在 {when} 提醒',
  'remind.cleared': '已取消提醒',
  'remind.ringing': '提醒',
  'remind.snooze': '10 分钟后',
  'remind.done': '知道了',
  'remind.badge': '提醒：{when}',
  'more.saved': '已保存 {name}',
  'more.saveFailed': '无法保存文件',
  'find.placeholder': '在便笺中查找',
  'find.noResults': '无结果',
  'find.prev': '上一个（Shift+Enter）',
  'find.next': '下一个（Enter）',
  'find.close': '关闭（Esc）',
  'note.close': '关闭（Ctrl+W）',
  'note.keepOnTop': '置顶：关闭（点击开启）',
  'note.keepingOnTop': '置顶：开启（点击关闭）',
  'note.resize': '拖动以调整大小',

  'font.handwriting': '手写',
  'font.clean': '简洁',
  'font.mono': '等宽',

  'color.buttercream': '奶油黄',
  'color.blush': '腮红粉',
  'color.sky': '天空蓝',
  'color.mint': '薄荷绿',
  'color.lilac': '丁香紫',
  'color.peach': '蜜桃色',
  'color.bubblegum': '泡泡糖粉',
  'color.seafoam': '海沫绿',

  'highlight.yellow': '黄色',
  'highlight.pink': '粉色',
  'highlight.green': '绿色',
  'highlight.blue': '蓝色',
  'highlight.purple': '紫色',

  'editor.placeholder': '写点什么……',
  'editor.highlightTitle': '{color}高亮',
  'editor.removeHighlight': '移除高亮',


  'update.available': '发现可用更新',
  'update.title': '新版本来了',
  'update.ready': '版本 {version} 已准备就绪，包含最新功能和修复。',
  'update.whatsNew': '更新内容',
  'update.skip': '跳过',
  'update.skipVersion': '跳过此版本',
  'update.later': '稍后',
  'update.now': '立即更新',
  'update.downloading': '正在下载更新',
  'update.downloadedOf': '{done} / {total} MB',
  'update.safe': '你的便笺很安全，完成后便笺会自动重启。',
  'update.keepOpen': '{progress}% · 请保持应用打开',
  'update.restarting': '正在重启……',
  'update.reopening': '便笺正在以新版本重新打开。',
  'update.failed': '更新未完成',
  'update.failedHint': '请检查网络连接后重试，你的便笺不受影响。',
  'update.retry': '重试',
  'update.close': '关闭',

  'whatsNew.badge': '新',
  'whatsNew.title': '便笺 {version} 更新内容',
  'whatsNew.1': '将便笺备份到文件夹，还可存为 PDF 或 Word',
  'whatsNew.2': '按 Ctrl+Alt+H 隐藏或恢复所有便笺',
  'whatsNew.3': '在 Mac 全屏应用上也能看到便笺',
  'whatsNew.4': '其他应用中的修改会同步回便笺',
  'whatsNew.ok': '开始使用',

  'template.todo': '待办清单',
  'template.daily': '每日便笺',
  'template.meeting': '会议记录',
  'template.project': '项目计划',
  'template.habit': '习惯打卡',
  'template.book': '读书笔记',
  'template.prosCons': '利弊分析',
  'template.grocery': '购物清单',
  'template.quick': '快速列表',
} as const;

export type MessageKey = keyof typeof zhMessages;

const enMessages: Record<MessageKey, string> = {
  'app.name': 'Pin Notes',
  'app.noteTitle': 'Pin Note',
  'app.listTitle': 'Pin Notes',

  'language.switchToEn': 'Switch to English',
  'language.switchToZh': 'Switch to Chinese',
  'language.button': 'EN',

  'notesList.title': 'Notes',
  'notesList.justNow': 'Just now',
  'notesList.minutesAgo': '{count}m ago',
  'notesList.hoursAgo': '{count}h ago',
  'notesList.daysAgo': '{count}d ago',
  'notesList.emptyNote': 'Empty note',
  'notesList.image': '[Image]',
  'notesList.switchToLight': 'Switch to light mode',
  'notesList.switchToDark': 'Switch to dark mode',
  'notesList.newNoteTitle': 'New note / from template',
  'notesList.blankNote': 'Blank note',
  'notesList.templates': 'Templates',
  'notesList.fromVault': 'From your backup folder',
  'notesList.vaultHintStart': 'Drop ',
  'notesList.vaultHintMiddle': ' files into a ',
  'notesList.vaultHintEnd': ' folder in your backup folder to use your own here.',
  'notesList.connectVaultCta': 'Choose a backup folder to use your own templates →',
  'backup.title': 'Back up notes',
  'backup.folder': 'Folder',
  'backup.saveAs': 'File type',
  'backup.type.md': 'Markdown',
  'backup.type.pdf': 'PDF',
  'backup.type.docx': 'Word',
  'backup.type.txt': 'Text',
  'backup.type.html': 'Web page',
  'backup.hintSync': 'Edits in other apps come back here',
  'backup.hintCopy': "Copies only, edits don't come back",
  'backup.saving': 'Saving your notes as {type}',
  'backup.left': 'Still saving: {count}',
  'backup.someFailed': "Couldn't save {count}. Trying again in a minute.",
  'backup.choose': 'Choose a folder',
  'backup.on': 'Backed up to {folder}',
  'backup.onTitle': 'Backup is on',
  'backup.show': 'Open',
  'backup.change': 'Change',
  'backup.stop': 'Stop',
  'backup.missing': 'Backup folder not found',
  'backup.missingText': 'Your notes are still safe in the app',
  'backup.failed': "Pin Notes can't save in that folder. Try another one.",
  'backup.doneOne': 'Backed up 1 note',
  'backup.doneOther': 'Backed up {count} notes',
  'backup.stopped': 'Backup is off. The files are still in the folder',
  'backup.busyTitle': 'This folder is in use',
  'backup.busyOne': 'It already has 1 other text file, which would become a sticky note too.',
  'backup.busyOther': 'It already has {count} other text files, which would become sticky notes too.',
  'backup.makeFolder': 'Make a new folder inside',
  'backup.useAnyway': 'Use it anyway',
  'backup.back': 'Back',
  'notesList.minimize': 'Minimize',
  'notesList.close': 'Close',
  'notesList.searchPlaceholder': 'Search notes...',
  'notesList.clearSearch': 'Clear search',
  'notesList.noNotes': 'No notes yet',
  'notesList.unpin': 'Unpin note',
  'notesList.pin': 'Pin note',
  'notesList.pinned': 'Pinned',
  'notesList.delete': 'Delete',
  'notesList.deleted': 'Note deleted',
  'notesList.undo': 'Undo',
  'notesList.newNote': 'New note',
  'notesList.noMatchesFor': 'Nothing found for “{query}”',
  'notesList.rename': 'Rename',
  'notesList.renamePlaceholder': 'Note title',
  'notesList.openFile': 'Open a file as a note (PDF, Word, web page, Markdown, text)',
  'notesList.openFailed': "Couldn't open that file",

  'note.notFound': 'Note not found',
  'note.allNotes': 'All notes',
  'note.changeColor': 'Change color',
  'note.font': 'Font: {name}',
  'note.smallerText': 'Smaller text',
  'note.largerText': 'Larger text',
  'note.switchToEdit': 'Switch to editing',
  'note.previewRendered': 'Preview the rendered note',
  'note.edit': 'Edit',
  'note.preview': 'Preview',
  'note.minimize': 'Minimize',
  'note.closeEsc': 'Close (Esc)',
  'note.hide': 'Hide (click the Pin Notes icon by the clock to bring it back)',
  'note.find': 'Find in note',
  'note.more': 'More: save as, text size',
  'more.saveAs': 'Save as',
  'more.pdf': 'PDF',
  'more.docx': 'Word document',
  'more.html': 'Web page',
  'more.md': 'Markdown',
  'more.txt': 'Plain text',
  'more.textSize': 'Text size',
  'remind.title': 'Remind me',
  'remind.hour': 'In 1 hour',
  'remind.evening': 'This evening',
  'remind.tomorrow': 'Tomorrow',
  'remind.pick': 'Pick a date and time',
  'remind.set': 'Set',
  'remind.remove': 'Remove',
  'remind.today': 'Today',
  'remind.tomorrowShort': 'Tomorrow',
  'remind.setFor': 'Reminder set for {when}',
  'remind.cleared': 'Reminder removed',
  'remind.ringing': 'Reminder',
  'remind.snooze': 'In 10 min',
  'remind.done': 'Done',
  'remind.badge': 'Reminder: {when}',
  'more.saved': 'Saved {name}',
  'more.saveFailed': "Couldn't save the file",
  'find.placeholder': 'Find in note',
  'find.noResults': 'No results',
  'find.prev': 'Previous match (Shift+Enter)',
  'find.next': 'Next match (Enter)',
  'find.close': 'Close (Esc)',
  'note.close': 'Close (Ctrl+W)',
  'note.keepOnTop': 'Keep on top: off (click to turn on)',
  'note.keepingOnTop': 'Keep on top: on (click to turn off)',
  'note.resize': 'Drag to resize',

  'font.handwriting': 'Handwriting',
  'font.clean': 'Clean',
  'font.mono': 'Mono',

  'color.buttercream': 'Buttercream',
  'color.blush': 'Blush',
  'color.sky': 'Sky',
  'color.mint': 'Mint',
  'color.lilac': 'Lilac',
  'color.peach': 'Peach',
  'color.bubblegum': 'Bubblegum',
  'color.seafoam': 'Seafoam',

  'highlight.yellow': 'Yellow',
  'highlight.pink': 'Pink',
  'highlight.green': 'Green',
  'highlight.blue': 'Blue',
  'highlight.purple': 'Purple',

  'editor.placeholder': 'Write something...',
  'editor.highlightTitle': '{color} highlight',
  'editor.removeHighlight': 'Remove highlight',


  'update.available': 'Update available',
  'update.title': 'A new version is here',
  'update.ready': 'Version {version} is ready, with the latest features and fixes.',
  'update.whatsNew': "What's new",
  'update.skip': 'Skip',
  'update.skipVersion': 'Skip this version',
  'update.later': 'Later',
  'update.now': 'Update now',
  'update.downloading': 'Downloading the update',
  'update.downloadedOf': '{done} of {total} MB',
  'update.safe': 'Your notes are safe. Pin Notes restarts by itself when it is done.',
  'update.keepOpen': '{progress}%, please keep the app open',
  'update.restarting': 'Restarting…',
  'update.reopening': 'Pin Notes is reopening on the new version.',
  'update.failed': "The update didn't finish",
  'update.failedHint': 'Check your internet connection and try again. Your notes are not affected.',
  'update.retry': 'Try again',
  'update.close': 'Close',

  'whatsNew.badge': 'New',
  'whatsNew.title': "What's new in Pin Notes {version}",
  'whatsNew.1': 'Back up your notes to a folder, even as PDF or Word',
  'whatsNew.2': 'Hide every note with Ctrl+Alt+H, and bring them back',
  'whatsNew.3': 'Notes stay over full screen apps on a Mac',
  'whatsNew.4': 'Edits made in other apps come back to your notes',
  'whatsNew.ok': 'Start writing',

  'template.todo': 'To-do list',
  'template.daily': 'Daily note',
  'template.meeting': 'Meeting notes',
  'template.project': 'Project plan',
  'template.habit': 'Habit tracker',
  'template.book': 'Book notes',
  'template.prosCons': 'Pros & cons',
  'template.grocery': 'Grocery list',
  'template.quick': 'Quick bullets',
};

const dictionaries: Record<Language, Record<MessageKey, string>> = {
  zh: zhMessages,
  en: enMessages,
};

function readStored(): Language {
  try {
    return localStorage.getItem(STORAGE_KEY) === 'zh' ? 'zh' : 'en';
  } catch {
    return 'en';
  }
}

let current: Language = readStored();
const listeners = new Set<() => void>();

function applyToDocument(lang: Language) {
  document.documentElement.lang = lang === 'zh' ? 'zh-CN' : 'en';
}

applyToDocument(current);

// Sync live across all open windows: a change in one window fires a `storage`
// event in the others (all webviews share the same localStorage origin).
window.addEventListener('storage', (e) => {
  if (e.key !== STORAGE_KEY) return;
  const next = readStored();
  if (next === current) return;
  current = next;
  applyToDocument(current);
  listeners.forEach((l) => l());
});

function applyLanguage(lang: Language) {
  if (lang === current) return;
  current = lang;
  try {
    localStorage.setItem(STORAGE_KEY, lang);
  } catch {
    // ignore persistence failures — in-memory state still updates
  }
  applyToDocument(lang);
  listeners.forEach((l) => l());
}

export function setLanguage(lang: Language) {
  if (lang === current) return;
  applyLanguage(lang);
  // Keep the Rust side (tray menu, window titles, persisted settings) in sync.
  invoke('set_language', { language: lang }).catch(() => {});
}

export function toggleLanguage() {
  setLanguage(current === 'zh' ? 'en' : 'zh');
}

// Tray menu can also switch the language. Rust broadcasts the change so every
// webview applies it locally (without echoing the invoke back to Rust).
listen<{ language: string }>('language-changed', (event) => {
  applyLanguage(event.payload.language === 'en' ? 'en' : 'zh');
}).catch(() => {});

function subscribe(cb: () => void) {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

export function t(key: MessageKey, params?: Record<string, string | number>): string {
  let text = dictionaries[current][key];
  if (!params) return text;
  return text.replace(/\{(\w+)\}/g, (_, name: string) =>
    params[name] !== undefined ? String(params[name]) : `{${name}}`,
  );
}

/** React hook returning the current language and translation helpers. */
export function useI18n() {
  const lang: Language = useSyncExternalStore(subscribe, () => current, () => 'en');
  return { lang, t, setLanguage, toggleLanguage };
}
