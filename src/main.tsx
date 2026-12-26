import { createRoot } from 'react-dom/client';
import { App } from './App.js';
import './styles.css';
import { APP } from './target.js';

if (APP) document.documentElement.classList.add('app'); // scopes the iPad-only CSS
createRoot(document.getElementById('root')!).render(<App />);
