import React, {useState} from 'react';
import {
  ActivityIndicator,
  FlatList,
  StatusBar,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';

// Works over USB after running: adb reverse tcp:8000 tcp:8000
const API = 'http://localhost:8000';

type Result = {file_name: string; page: number; snippet: string};

export default function App() {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<Result[]>([]);
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState('Type a word and tap Search');

  const search = async () => {
    const q = query.trim();
    if (!q) {
      return;
    }
    setLoading(true);
    setMessage('');
    try {
      const response = await fetch(`${API}/search?q=${encodeURIComponent(q)}`);
      if (!response.ok) {
        throw new Error('Server error');
      }
      const data: Result[] = await response.json();
      setResults(data);
      setMessage(data.length ? '' : 'No matches found');
    } catch {
      setResults([]);
      setMessage('Cannot reach the server. Is it running?');
    } finally {
      setLoading(false);
    }
  };

  return (
    <View style={styles.screen}>
      <StatusBar barStyle="dark-content" backgroundColor="#fff" />
      <Text style={styles.title}>WhereIsIt</Text>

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
