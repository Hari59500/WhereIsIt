import React, {useEffect, useMemo, useRef, useState} from 'react';
import {
  ActivityIndicator,
  AppState,
  FlatList,
  NativeModules,
  StatusBar,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import {
  errorCodes,
  isErrorWithCode,
  pick,
  types,
} from '@react-native-documents/picker';

type Page = {file_name: string; page: number; text: string};
type Result = {file_name: string; page: number; snippet: string};

// Position of the word in the text, or -1
function findAt(text: string, q: string, whole: boolean) {
  if (!whole) {
    return text.toLowerCase().indexOf(q.toLowerCase());
  }
  const safe = q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = new RegExp(`(^|[^a-z0-9])${safe}(?![a-z0-9])`, 'i').exec(text);
  return match ? match.index + match[1].length : -1;
}

export default function App() {
  const [query, setQuery] = useState('');
  const [searched, setSearched] = useState('');
  const [pages, setPages] = useState<Page[]>([]);
  const [wholeWord, setWholeWord] = useState(false);
  const [onePerFile, setOnePerFile] = useState(true);
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState('Add a PDF to start');

  const scanning = useRef(false);

  const loadSaved = async () => {
    const saved: Page[] = await NativeModules.PdfText.load();
    setPages(saved);
  };

  const scan = async (askPermission: boolean) => {
    if (scanning.current) {
      return;
    }
    scanning.current = true;
    try {
      if (!(await NativeModules.PdfText.hasAccess())) {
        if (askPermission) {
          NativeModules.PdfText.requestAccess();
        }
        return;
      }
      setLoading(true);
      setMessage('Scanning your phone...');
      // Show which file is being read
      const timer = setInterval(async () => {
        const text = await NativeModules.PdfText.progress();
        if (text && scanning.current) {
          setMessage(`Scanning... ${text}`);
        }
      }, 1000);
      const r = await NativeModules.PdfText.scan().finally(() =>
        clearInterval(timer),
      );
      await loadSaved();
      setMessage(
        `${r.total} PDFs found, ${r.added} newly read, ${r.failed} failed`,
      );
    } catch {
      setMessage('Scan failed');
    } finally {
      setLoading(false);
      scanning.current = false;
    }
  };

  // Scan when the app opens, and when you return from the settings screen
  useEffect(() => {
    loadSaved()
      .then(() => scan(false))
      .catch(() => setMessage('Could not load saved PDFs'));
    const listener = AppState.addEventListener('change', state => {
      if (state === 'active') {
        scan(false);
      }
    });
    return () => listener.remove();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const addPdf = async () => {
    try {
      const [file] = await pick({type: [types.pdf]});
      const name = file.name ?? 'document.pdf';
      setLoading(true);
      setSearched('');
      setMessage('Reading...');

      const texts: string[] = await NativeModules.PdfText.extract(file.uri, name);
      setPages(old => [
        ...old.filter(p => p.file_name !== name),
        ...texts.map((text, i) => ({file_name: name, page: i + 1, text})),
      ]);
      setMessage(`Added ${name} (${texts.length} pages)`);
    } catch (error) {
      if (
        isErrorWithCode(error) &&
        error.code === errorCodes.OPERATION_CANCELED
      ) {
        return;
      }
      setMessage('Could not read this PDF');
    } finally {
      setLoading(false);
    }
  };

  const search = () => {
    setSearched(query.trim());
    setMessage('');
  };

  const results = useMemo(() => {
    const found: Result[] = [];
    if (!searched) {
      return found;
    }
    for (const p of pages) {
      const text = p.text.replace(/\s+/g, ' ');
      const at = findAt(text, searched, wholeWord);
      if (at >= 0) {
        found.push({
          file_name: p.file_name,
          page: p.page,
          snippet: text.slice(
            Math.max(at - 60, 0),
            at + searched.length + 60,
          ),
        });
      }
    }
    return found;
  }, [pages, searched, wholeWord]);

  // Either one card per matching page, or one card per file
  const cards = useMemo(() => {
    const byFile = new Map<string, Result & {list: number[]}>();
    for (const r of results) {
      const key = onePerFile ? r.file_name : `${r.file_name}-${r.page}`;
      const card = byFile.get(key);
      if (card) {
        card.list.push(r.page);
      } else {
        byFile.set(key, {...r, list: [r.page]});
      }
    }
    return [...byFile.values()];
  }, [results, onePerFile]);

  const pageLabel = (list: number[]) => {
    if (list.length === 1) {
      return `Page ${list[0]}`;
    }
    const more = list.length > 3 ? ` + ${list.length - 3} more` : '';
    return `Pages ${list.slice(0, 3).join(', ')}${more}`;
  };

  const openPdf = (name: string) => {
    NativeModules.PdfText.open(name).catch(() =>
      setMessage('Cannot open this file. Tap Scan phone and try again.'),
    );
  };

  // Shows the searched word highlighted inside the snippet
  const highlight = (text: string) => {
    const q = searched.toLowerCase();
    const at = q ? findAt(text, q, wholeWord) : -1;
    if (!q || at < 0) {
      return text;
    }
    return (
      <>
        {text.slice(0, at)}
        <Text style={styles.match}>{text.slice(at, at + q.length)}</Text>
        {text.slice(at + q.length)}
      </>
    );
  };

  return (
    <View style={styles.screen}>
      <StatusBar barStyle="light-content" />
      <View style={styles.header}>
        <Text style={styles.title}>WhereIsIt</Text>
        <Text style={styles.subtitle}>Find any word in your PDFs</Text>
        <TextInput
          style={styles.input}
          value={query}
          onChangeText={setQuery}
          onSubmitEditing={search}
          placeholder="Type a word, then press search"
          placeholderTextColor="#888"
          returnKeyType="search"
        />
      </View>

      <View style={styles.row}>
        <TouchableOpacity
          style={styles.chip}
          onPress={() => scan(true)}
          disabled={loading}>
          <Text style={styles.chipText}>Scan phone</Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={styles.chip}
          onPress={addPdf}
          disabled={loading}>
          <Text style={styles.chipText}>+ Add PDF</Text>
        </TouchableOpacity>
      </View>

      <View style={styles.ticks}>
        <TouchableOpacity onPress={() => setOnePerFile(!onePerFile)}>
          <Text style={styles.tick}>
            {onePerFile ? '☑' : '☐'} One result per file
          </Text>
        </TouchableOpacity>
        <TouchableOpacity onPress={() => setWholeWord(!wholeWord)}>
          <Text style={styles.tick}>
            {wholeWord ? '☑' : '☐'} Whole word only
          </Text>
        </TouchableOpacity>
      </View>

      {loading && <ActivityIndicator size="large" color="#4f46e5" />}
      {!!message && <Text style={styles.message}>{message}</Text>}
      {!!searched && !loading && (
        <Text style={styles.count}>
          {results.length
            ? `${results.length} matching pages`
            : 'No matches found'}
        </Text>
      )}

      <FlatList
        data={cards}
        keyExtractor={item => `${item.file_name}-${item.page}`}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={styles.list}
        renderItem={({item}) => {
          const parts = item.file_name.split('/');
          const name = parts.pop();
          return (
            <TouchableOpacity
              style={styles.card}
              onPress={() => openPdf(item.file_name)}>
              <View style={styles.cardTop}>
                <Text style={styles.file} numberOfLines={2}>
                  {name}
                </Text>
                <Text style={styles.badge}>{pageLabel(item.list)}</Text>
              </View>
              {parts.length > 0 && (
                <Text style={styles.folder} numberOfLines={1}>
                  {parts.join(' / ')}
                </Text>
              )}
              <Text style={styles.snippet}>{highlight(item.snippet)}</Text>
            </TouchableOpacity>
          );
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  screen: {flex: 1, backgroundColor: '#f3f4f6'},
  header: {
    backgroundColor: '#4f46e5',
    padding: 20,
    paddingTop: 52,
    borderBottomLeftRadius: 24,
    borderBottomRightRadius: 24,
  },
  title: {fontSize: 28, fontWeight: 'bold', color: '#fff'},
  subtitle: {color: '#e0e7ff', marginBottom: 16},
  input: {
    backgroundColor: '#fff',
    borderRadius: 14,
    paddingHorizontal: 16,
    color: '#111',
    fontSize: 16,
  },
  row: {flexDirection: 'row', paddingHorizontal: 16, paddingTop: 12, gap: 10},
  chip: {
    flex: 1,
    backgroundColor: '#fff',
    borderRadius: 12,
    padding: 12,
    alignItems: 'center',
    elevation: 2,
  },
  chipText: {color: '#4f46e5', fontWeight: 'bold'},
  ticks: {
    flexDirection: 'row',
    justifyContent: 'space-around',
    paddingTop: 14,
  },
  tick: {color: '#374151', fontSize: 15},
  message: {color: '#555', textAlign: 'center', margin: 12},
  count: {color: '#6b7280', marginHorizontal: 18, marginTop: 12},
  list: {padding: 16},
  card: {
    backgroundColor: '#fff',
    borderRadius: 16,
    padding: 14,
    marginBottom: 12,
    elevation: 2,
  },
  cardTop: {flexDirection: 'row', alignItems: 'flex-start', gap: 8},
  file: {flex: 1, fontWeight: 'bold', color: '#111'},
  badge: {
    maxWidth: '50%',
    backgroundColor: '#eef2ff',
    color: '#4f46e5',
    fontWeight: 'bold',
    borderRadius: 8,
    paddingHorizontal: 8,
    paddingVertical: 2,
  },
  folder: {color: '#9ca3af', fontSize: 12, marginTop: 2},
  snippet: {color: '#374151', marginTop: 8, lineHeight: 20},
  match: {backgroundColor: '#fde68a', color: '#111', fontWeight: 'bold'},
});