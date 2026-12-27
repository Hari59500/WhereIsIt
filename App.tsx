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
  const [onePerFile, setOnePerFile] = useState(false);
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState('Tap Sync files and allow access');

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
        r.added || r.failed
          ? `${r.added} new files read, ${r.failed} failed`
          : 'Your library is up to date',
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
      .then(() => scan(true))
      .catch(() => setMessage('Could not load saved PDFs'));
    const listener = AppState.addEventListener('change', state => {
      if (state === 'active') {
        scan(false);
      }
    });
    return () => listener.remove();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const search = () => {
    setSearched(query.trim());
    setMessage('');
  };

  const [results, setResults] = useState<Result[]>([]);
  const [searching, setSearching] = useState(false);

  // Search in small batches so the screen and animation do not freeze
  useEffect(() => {
    let cancelled = false;
    const found: Result[] = [];
    let index = 0;
    setResults([]);
    setSearching(!!searched);

    const step = () => {
      if (cancelled || !searched) {
        return;
      }
      const end = Math.min(index + 200, pages.length);
      for (; index < end; index++) {
        const p = pages[index];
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
      if (index < pages.length) {
        setTimeout(step, 0);
      } else {
        setResults(found);
        setSearching(false);
      }
    };
    setTimeout(step, 50);

    return () => {
      cancelled = true;
    };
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

  const fileCount = useMemo(
    () => new Set(pages.map(p => p.file_name)).size,
    [pages],
  );

  const pageLabel = (list: number[]) => {
    if (list.length === 1) {
      return `Page ${list[0]}`;
    }
    const more = list.length > 3 ? ` + ${list.length - 3} more` : '';
    return `Pages ${list.slice(0, 3).join(', ')}${more}`;
  };

  const openPdf = (name: string) => {
    NativeModules.PdfText.open(name).catch(() =>
      setMessage('Cannot open this file. Tap Sync files and try again.'),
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
        <Text style={styles.subtitle}>Private, offline PDF search</Text>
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
          style={[styles.chip, styles.primary]}
          onPress={() => scan(true)}
          disabled={loading}>
          <Text style={[styles.chipText, styles.primaryText]}>↻  Sync now</Text>
        </TouchableOpacity>
      </View>

      <View style={styles.ticks}>
        {[
          {label: 'Group by file', on: onePerFile, set: setOnePerFile},
          {label: 'Exact word', on: wholeWord, set: setWholeWord},
        ].map(f => (
          <TouchableOpacity
            key={f.label}
            style={[styles.pill, f.on && styles.pillOn]}
            onPress={() => f.set(!f.on)}>
            <Text style={[styles.tick, f.on && styles.tickOn]}>
              {f.on ? '✓  ' : ''}
              {f.label}
            </Text>
          </TouchableOpacity>
        ))}
      </View>

      {loading && <ActivityIndicator size="large" color="#4f46e5" />}
      {!!message && <Text style={styles.message}>{message}</Text>}
      {searching && (
        <View>
          <ActivityIndicator size="large" color="#4f46e5" />
          <Text style={styles.message}>Searching your PDFs...</Text>
        </View>
      )}
      {!!searched && !loading && !searching && (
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
        ListEmptyComponent={
          !searched && !loading ? (
            <View>
              <View style={[styles.card, styles.stats]}>
                {[
                  {value: fileCount, label: 'Documents'},
                  {value: pages.length, label: 'Pages indexed'},
                ].map(item => (
                  <View key={item.label} style={styles.stat}>
                    <Text style={styles.statValue}>
                      {item.value.toLocaleString()}
                    </Text>
                    <Text style={styles.statLabel}>{item.label}</Text>
                  </View>
                ))}
              </View>
              <View style={styles.card}>
                <Text style={styles.file}>How it works</Text>
                {[
                  'Search any word inside your PDFs',
                  'See the file and page where it appears',
                  'Tap a result to open the document',
                  'Everything stays on your phone',
                ].map((tip, i) => (
                  <View key={tip} style={styles.tipRow}>
                    <Text style={styles.tipNumber}>{i + 1}</Text>
                    <Text style={styles.tipText}>{tip}</Text>
                  </View>
                ))}
              </View>
            </View>
          ) : null
        }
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
    backgroundColor: '#1e1b4b',
    padding: 20,
    paddingTop: 52,
    borderBottomLeftRadius: 24,
    borderBottomRightRadius: 24,
  },
  title: {fontSize: 28, fontWeight: 'bold', color: '#fff'},
  subtitle: {color: '#e0e7ff', fontSize: 15, marginBottom: 16},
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
  primary: {borderWidth: 1, borderColor: '#c7d2fe', elevation: 0},
  primaryText: {color: '#4f46e5'},
  ticks: {flexDirection: 'row', gap: 8, paddingHorizontal: 16, paddingTop: 12},
  pill: {
    borderWidth: 1,
    borderColor: '#d1d5db',
    borderRadius: 20,
    paddingHorizontal: 14,
    paddingVertical: 7,
  },
  pillOn: {backgroundColor: '#eef2ff', borderColor: '#4f46e5'},
  tick: {color: '#4b5563', fontSize: 13, fontWeight: '600'},
  tickOn: {color: '#4338ca'},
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
  stats: {flexDirection: 'row', paddingVertical: 18},
  stat: {flex: 1, alignItems: 'center'},
  statValue: {fontSize: 26, fontWeight: 'bold', color: '#111827'},
  statLabel: {color: '#6b7280', fontSize: 13, marginTop: 2},
  tipRow: {flexDirection: 'row', alignItems: 'center', gap: 12, marginTop: 14},
  tipNumber: {
    width: 24,
    height: 24,
    borderRadius: 12,
    backgroundColor: '#eef2ff',
    color: '#4f46e5',
    fontWeight: 'bold',
    textAlign: 'center',
    lineHeight: 24,
  },
  tipText: {flex: 1, color: '#374151'},
  match: {backgroundColor: '#fde68a', color: '#111', fontWeight: 'bold'},
});