# WhereIsIt

An offline Android app that searches **inside** the files on your phone and shows where a word appears.

<img src="screenshots/home.png" alt="Home screen" width="300">

## Features

- Reads PDF, Word (DOCX), PowerPoint, Excel (XLSX), CSV, text, Markdown, JSON and code files
- Shows the page, slide or sheet of each match
- Shows matching text with the searched word highlighted
- Filters by file type, groups by file, or matches exact words only
- Opens a file with a tap
- Reads only new or changed files on later syncs
- Works offline; your files never leave the phone

## Tech stack

- React Native 0.89.1 and TypeScript for the app screen
- Kotlin native module
- PdfBox-Android for PDF text, XML parsing for Office files
- SQLite full-text search (FTS4)

## How it works

1. A Kotlin module finds supported files on the phone.
2. It reads two files at a time and extracts their text.
3. The text is saved in a SQLite full-text index. File size and modified time show which files changed.
4. Searches run on that index, so the app does not load all the text into memory.

## Run it

Needs a React Native Android setup and a phone with Android 11 or later.

```
git clone -b on-phone https://github.com/Hari59500/WhereIsIt.git
cd WhereIsIt
npm install
npm run android
```

Allow **All files access** when the app asks.

## Limitations

- Search matches whole words and the start of words
- Scanned (image-only) PDFs and old DOC, XLS and PPT files are not supported
- Very long non-PDF text is cut off at 500,000 characters
- The first scan is slow when there are many files
- The app scans only while it is open