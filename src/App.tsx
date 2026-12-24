import { lazy, Suspense } from 'react';
import { NoteLoader } from './components/Loader';
import { TooltipLayer } from './components/TooltipLayer';
import './store/theme';
import './styles/notes.css';

// Each window only loads the code it shows: the list never loads the editor.
const NoteWindow = lazy(() => import('./components/NoteWindow').then((m) => ({ default: m.NoteWindow })));
const NotesList = lazy(() => import('./components/NotesList').then((m) => ({ default: m.NotesList })));

const params = new URLSearchParams(window.location.search);
const isList = params.get('view') === 'list';
const noteId = params.get('noteId');

function App() {
  return (
    <Suspense fallback={isList ? <div className="notes-list-window" /> : <NoteLoader />}>
      {isList ? <NotesList /> : noteId ? <NoteWindow noteId={noteId} /> : <NoteLoader />}
      <TooltipLayer />
    </Suspense>
  );
}

export default App;
