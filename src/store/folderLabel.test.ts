import { expect, test } from 'vitest';
import { folderLabel } from './folderLabel';

test('a backup folder is named by the end of its path', () => {
  expect(folderLabel('/Users/me/Dropbox/Pin Notes')).toBe('Dropbox › Pin Notes');
  expect(folderLabel('C:\\Users\\me\\OneDrive\\Pin Notes')).toBe('OneDrive › Pin Notes');
  expect(folderLabel('/Users/me/Library/Mobile Documents/com~apple~CloudDocs/Pin Notes')).toBe('iCloud Drive › Pin Notes');
  expect(folderLabel('/Users/me/Notes')).toBe('Notes');
  expect(folderLabel('D:\\Notes')).toBe('Notes');
});
