import React, {useEffect, useRef, useState} from 'react';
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

export default function App() {
  const [query, setQuery] = useState('');
  const [pages, setPages] = useState<Page[]>([]);
  const [results, setResults] = useState<Result[]>([]);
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
      const r = await NativeModules.PdfText.scan();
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
      setResults([]);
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
    const q = query.trim().toLowerCase();
    if (!q) {
      return;
    }
    const found: Result[] = [];
    for (const p of pages) {
      const text = p.text.replace(/\s+/g, ' ');
      const at = text.toLowerCase().indexOf(q);
      if (at >= 0) {
        found.push({
          file_name: p.file_name,
          page: p.page,
          snippet: text.slice(Math.max(at - 60, 0), at + q.length + 60),
        });
      }
    }
    setResults(found);
    setMessage(found.length ? '' : 'No matches found');
  };

  return (
    <View style={styles.screen}>
      <StatusBar barStyle="dark-content" />
      <Text style={styles.title}>WhereIsIt</Text>

      <TouchableOpacity
        style={styles.uploadButton}
        onPress={addPdf}
        disabled={loading}>
        <Text style={styles.buttonText}>Add PDF</Text>
      </TouchableOpacity>

      <TouchableOpacity
        style={styles.uploadButton}
        onPress={() => scan(true)}
        disabled={loading}>
        <Text style={styles.buttonText}>Scan phone</Text>
      </TouchableOpacity>

      <View style={styles.row}>
        <TextInput
          style={styles.input}
          value={query}
          onChangeText={setQuery}
          onSubmitEditing={search}
          placeholder="Search inside PDFs"
          placeholderTextColor="#888"
          returnKeyType="search"
        />
        <TouchableOpacity style={styles.button} onPress={search}>
          <Text style={styles.buttonText}>Search</Text>
        </TouchableOpacity>
      </View>

      {loading && <ActivityIndicator size="large" />}
      {!!message && <Text style={styles.message}>{message}</Text>}

      <FlatList
        data={results}
        keyExtractor={item => `${item.file_name}-${item.page}`}
        keyboardShouldPersistTaps="handled"
        renderItem={({item}) => (
          <View style={styles.card}>
            <Text style={styles.file}>{item.file_name}</Text>
            <Text style={styles.page}>Page {item.page}</Text>
            <Text style={styles.snippet}>{item.snippet}</Text>
          </View>
        )}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  screen: {flex: 1, backgroundColor: '#fff', padding: 16, paddingTop: 48},
  title: {fontSize: 28, fontWeight: 'bold', color: '#111', marginBottom: 16},
  row: {flexDirection: 'row', marginBottom: 16},
  input: {
    flex: 1,
    borderWidth: 1,
    borderColor: '#ccc',
    borderRadius: 8,
    paddingHorizontal: 12,
    color: '#111',
  },
  button: {
    marginLeft: 8,
    backgroundColor: '#2563eb',
    borderRadius: 8,
    paddingHorizontal: 16,
    justifyContent: 'center',
  },
  uploadButton: {
    backgroundColor: '#16a34a',
    borderRadius: 8,
    padding: 14,
    alignItems: 'center',
    marginBottom: 12,
  },
  buttonText: {color: '#fff', fontWeight: 'bold'},
  message: {color: '#555', textAlign: 'center', marginVertical: 12},
  card: {
    borderWidth: 1,
    borderColor: '#ddd',
    borderRadius: 8,
    padding: 12,
    marginBottom: 10,
  },
  file: {fontWeight: 'bold', color: '#111'},
  page: {color: '#2563eb', marginVertical: 4},
  snippet: {color: '#333'},
});