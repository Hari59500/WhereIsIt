# WhereIsIt

An offline Android app that searches **inside** the PDFs on your phone and shows the file and page where a word appears.

![Home screen](screenshots/home.png)

## Features

- Finds PDFs on the phone and reads them automatically
- Shows matching pages with the searched word highlighted
- Group results by file, or match exact words only
- Opens a PDF with a tap
- Reads only new or changed files on later syncs
- Works offline; your files never leave the phone

## Tech stack

- React Native 0.89.1 and TypeScript for the app screen
- Kotlin native module
- PdfBox-Android for text extraction
- SQLite for storage

## How it works

1. A Kotlin module walks the phone storage and finds PDF files.
2. PdfBox extracts the text of each page.
3. The text is saved in SQLite. File size and modified time show which files changed.
4. The app searches the saved pages in small batches, so the screen stays responsive.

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

- Scanned (image-only) PDFs are not searchable
- The first scan is slow when there are many PDFs
- The app scans only while it is open

## Planned

- TXT, DOCX and PPTX search
- Faster search with SQLite full-text search