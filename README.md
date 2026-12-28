# WhereIsIt

An offline Android app that searches **inside** the files on your phone and shows where a word appears.

![Home screen](screenshots/home.png)

## Features

- Reads PDF, Word (DOCX), PowerPoint, Excel (XLSX), CSV, text, Markdown, JSON and code files
- Shows the page, slide or sheet of each match
- Highlights the searched word
- Filters by file type, groups by file, or matches exact words only
- Opens a file with a tap
- Reads only new or changed files on later syncs
- Works offline; your files never leave the phone

## Tech stack

- React Native 0.89.1 and TypeScript
- Kotlin native module
- PdfBox-Android and XML parsing for text extraction
- SQLite full-text search (FTS4)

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
- Scanned PDFs and old DOC, XLS and PPT files are not supported
- Very long non-PDF text is cut off at 500,000 characters
- The first scan is slow when there are many files
- The app scans only while it is open