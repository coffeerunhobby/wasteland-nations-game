import { createRoot } from 'react-dom/client';
import { App } from './App';
import { FxLab } from './ui/FxLab';
import './styles.css';

// `?fx` mounts the particle-FX test range INSTEAD of the game (docs/DESIGN/particle-fx.md §4) —
// effects are proven in isolation there, so the town/battle loop can't be disturbed by the lab.
const fxLab = new URLSearchParams(window.location.search).has('fx');

const el = document.getElementById('root');
if (el) {
  createRoot(el).render(fxLab ? <FxLab /> : <App />);
}
