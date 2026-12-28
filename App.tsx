import React, {useEffect, useMemo, useRef, useState} from 'react';
import {
  ActivityIndicator,
  AppState,
  FlatList,
  NativeModules,
  ScrollView,
  StatusBar,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';

type Result = {file_name: string; page: number; snippet: string};

const CODE = [
  'json', 'java', 'kt', 'js', 'jsx', 'ts', 'tsx',
  'py', 'c', 'cpp', 'h', 'sql', 'html', 'css',
];

// File type filter buttons, with the file endings each one shows
const KINDS = [
  {label: 'All', exts: [] as string[]},
  {label: 'PDF', exts: ['pdf']},
  {label: 'Word', exts: ['docx']},
  {label: 'PPT', exts: ['pptx']},
  {label: 'Excel', exts: ['xlsx', 'csv']},
  {label: 'Text', exts: ['txt', 'md']},
  {label: 'JSON', exts: ['json']},
  {label: 'Code', exts: CODE.filter(e => e !== 'json')},
];

const extOf = (name: string) => name.split('.').pop()!.toLowerCase();

// Short label and colour for each file type
const TAGS: Record<string, {label: string; color: string}> = {
  pdf: {label: 'PDF', color: '#dc2626'},
  docx: {label: 'DOC', color: '#2563eb'},
  pptx: {label: 'PPT', color: '#ea580c'},
  xlsx: {label: 'XLS', color: '#16a34a'},
  csv: {label: 'CSV', color: '#16a34a'},
  json: {label: 'JSON', color: '#ca8a04'},
  txt: {label: 'TXT', color: '#4b5563'},
  md: {label: 'MD', color: '#4b5563'},
};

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
  const [stats, setStats] = useState({
    files: 0,
    types: {} as Record<string, number>,
  });
  // Goes up after each scan, so the current search runs again
  const [version, setVersion] = useState(0);
  const [wholeWord, setWholeWord] = useState(false);
  const [onePerFile, setOnePerFile] = useState(false);
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState('Tap Sync files and allow access');

  const [kind, setKind] = useState('All');

  const scanning = useRef(false);

  // True only on the very first open, when nothing has been scanned before
  const [firstOpen, setFirstOpen] = useState(false);
  const checked = useRef(false);

  const loadStats = async () => {
    const latest = await NativeModules.PdfText.stats();
    if (!checked.current) {
      checked.current = true;
      setFirstOpen(latest.files === 0);
    }
    setStats(latest);
    setVersion(v => v + 1);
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
      await loadStats();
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
    loadStats()
      .then(() => scan(true))
      .catch(() => setMessage('Could not load saved files'));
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

  // SQLite does the search, using its full-text index
  useEffect(() => {
    let cancelled = false;
    if (!searched) {
      setResults([]);
      setSearching(false);
      return;
    }
    setSearching(true);
    NativeModules.PdfText.search(searched, wholeWord)
      .then((found: Result[]) => {
        if (!cancelled) {
          setResults(
            found.map(r => ({...r, snippet: r.snippet.replace(/\s+/g, ' ')})),
          );
          setSearching(false);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setResults([]);
          setSearching(false);
          setMessage('Search failed');
        }
      });
    return () => {
      cancelled = true;
    };
  }, [searched, wholeWord, version]);

  // Keep only the chosen file type
  const shown = useMemo(
    () => {
      const exts = KINDS.find(k => k.label === kind)!.exts;
      return exts.length
        ? results.filter(r => exts.includes(extOf(r.file_name)))
        : results;
    },
    [results, kind],
  );

  // Either one card per matching page, or one card per file
  const cards = useMemo(() => {
    const byFile = new Map<string, Result & {list: number[]}>();
    for (const r of shown) {
      const key = onePerFile ? r.file_name : `${r.file_name}-${r.page}`;
      const card = byFile.get(key);
      if (card) {
        card.list.push(r.page);
      } else {
        byFile.set(key, {...r, list: [r.page]});
      }
    }
    return [...byFile.values()];
  }, [shown, onePerFile]);

  const pageLabel = (file: string, list: number[]) => {
    // Page 0 means the file type has no page numbers
    if (list[0] === 0) {
      return extOf(file) === 'docx' ? 'Word' : 'File';
    }
    const units: Record<string, string> = {pptx: 'Slide', xlsx: 'Sheet'};
    const unit = units[extOf(file)] ?? 'Page';
    if (list.length === 1) {
      return `${unit} ${list[0]}`;
    }
    const more = list.length > 3 ? ` + ${list.length - 3} more` : '';
    return `${unit}s ${list.slice(0, 3).join(', ')}${more}`;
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

  // "105 of 1362" in the message becomes the width of the progress bar
  const progress = message.match(/(\d+) of (\d+)/);
  const percent = progress
    ? (100 * Number(progress[1])) / Number(progress[2])
    : 0;

  return (
    <View style={styles.screen}>
      <StatusBar barStyle="light-content" />
      <View style={styles.header}>
        <Text style={styles.title}>WhereIsIt</Text>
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

      {/* One row that slides sideways, so it never wraps */}
      <ScrollView
        horizontal
        style={styles.typeRow}
        contentContainerStyle={styles.typeContent}
        showsHorizontalScrollIndicator={false}
        keyboardShouldPersistTaps="handled">
        {KINDS.map(k => (
          <TouchableOpacity
            key={k.label}
            style={[styles.pill, kind === k.label && styles.pillOn]}
            onPress={() => setKind(k.label)}>
            <Text style={[styles.tick, kind === k.label && styles.tickOn]}>
              {k.label}
            </Text>
          </TouchableOpacity>
        ))}
      </ScrollView>

      {loading && <ActivityIndicator size="large" color="#4f46e5" />}
      {!!message && (
        <View>
          <Text style={[styles.message, loading && styles.scanCount]}>
            {message.split(': ')[0]}
          </Text>
          {loading && !!progress && (
            <View style={styles.track}>
              <View style={[styles.bar, {width: `${percent}%`}]} />
            </View>
          )}
          {message.includes(': ') && (
            <Text style={styles.scanFile} numberOfLines={1}>
              {message.slice(message.indexOf(': ') + 2).split('/').pop()}
            </Text>
          )}
        </View>
      )}
      {searching && (
        <View>
          <ActivityIndicator size="large" color="#4f46e5" />
          <Text style={styles.message}>Searching your files...</Text>
        </View>
      )}
      {!!searched && !loading && !searching && (
        <Text style={styles.count}>
          {shown.length
            ? `${shown.length} matches`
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
              <View style={styles.card}>
                <Text style={styles.statValue}>
                  {stats.files.toLocaleString()}
                </Text>
                <Text style={styles.statLabel}>Files ready to search</Text>
                <View style={styles.counts}>
                  {KINDS.slice(1).map(k => {
                    const total = k.exts.reduce(
                      (sum, ext) => sum + (stats.types[ext] ?? 0),
                      0,
                    );
                    return (
                      <View key={k.label} style={styles.countBox}>
                        <Text style={styles.countValue}>
                          {total.toLocaleString()}
                        </Text>
                        <Text style={styles.statLabel}>{k.label}</Text>
                      </View>
                    );
                  })}
                </View>
              </View>
              {firstOpen && (
                <View style={styles.card}>
                  <Text style={styles.file}>How it works</Text>
                  {[
                    'Search PDF, Word, PPT, Excel, text and code files',
                    'See the file, page or slide where it appears',
                    'Tap a result to open the file',
                  ].map((tip, i) => (
                    <View key={tip} style={styles.tipRow}>
                      <Text style={styles.tipNumber}>{i + 1}</Text>
                      <Text style={styles.tipText}>{tip}</Text>
                    </View>
                  ))}
                </View>
              )}
            </View>
          ) : null
        }
        renderItem={({item}) => {
          const parts = item.file_name.split('/');
          const name = parts.pop();
          const ext = extOf(item.file_name);
          const tag =
            TAGS[ext] ??
            (CODE.includes(ext) ? {label: 'CODE', color: '#7c3aed'} : undefined);
          return (
            <TouchableOpacity
              style={styles.card}
              onPress={() => openPdf(item.file_name)}>
              <View style={styles.cardTop}>
                {tag && (
                  <Text style={[styles.tag, {backgroundColor: tag.color}]}>
                    {tag.label}
                  </Text>
                )}
                <Text style={styles.file} numberOfLines={2}>
                  {name}
                </Text>
                <Text style={styles.badge}>{pageLabel(item.file_name, item.list)}</Text>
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
    paddingTop: 46,
    borderBottomLeftRadius: 24,
    borderBottomRightRadius: 24,
  },
  title: {
    fontSize: 28,
    fontWeight: 'bold',
    color: '#fff',
    marginBottom: 16,
  },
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
    padding: 9,
    alignItems: 'center',
    elevation: 2,
  },
  chipText: {color: '#4f46e5', fontWeight: 'bold'},
  primary: {borderWidth: 1, borderColor: '#c7d2fe', elevation: 0},
  primaryText: {color: '#4f46e5'},
  ticks: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8, 
    paddingHorizontal: 16,
    paddingTop: 12,
  },
  typeRow: {flexGrow: 0, flexShrink: 0, marginTop: 10},
  typeContent: {gap: 8, paddingHorizontal: 16},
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
  scanCount: {fontSize: 20, fontWeight: 'bold', color: '#111827'},
  scanFile: {
    color: '#9ca3af',
    fontSize: 12,
    textAlign: 'center',
    marginHorizontal: 24,
  },
  track: {
    height: 8,
    marginHorizontal: 40,
    marginBottom: 10,
    borderRadius: 4,
    backgroundColor: '#e5e7eb',
    overflow: 'hidden',
  },
  bar: {height: 8, backgroundColor: '#4f46e5'},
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
  tag: {
    color: '#fff',
    fontSize: 11,
    fontWeight: 'bold',
    borderRadius: 6,
    paddingHorizontal: 6,
    paddingVertical: 3,
  },
  folder: {color: '#9ca3af', fontSize: 12, marginTop: 2},
  snippet: {color: '#374151', marginTop: 8, lineHeight: 20},
  statValue: {
    fontSize: 30,
    fontWeight: 'bold',
    color: '#111827',
    textAlign: 'center',
  },
  statLabel: {color: '#6b7280', fontSize: 13, textAlign: 'center'},
  counts: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
    gap: 8,
    marginTop: 14,
  },
  countBox: {
    width: '23%',
    backgroundColor: '#eef2ff',
    borderRadius: 10,
    paddingVertical: 8,
  },
  countValue: {
    fontSize: 17,
    fontWeight: 'bold',
    color: '#4f46e5',
    textAlign: 'center',
  },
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