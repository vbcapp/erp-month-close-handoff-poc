// 進入點：字型與樣式全部打包進網站（不載入外部字型），再啟動畫面。
import '@fontsource/ibm-plex-sans/latin-400.css';
import '@fontsource/ibm-plex-sans/latin-500.css';
import '@fontsource/ibm-plex-sans/latin-600.css';
import '@fontsource/ibm-plex-mono/latin-400.css';
import '@fontsource/ibm-plex-mono/latin-500.css';
import '@fontsource-variable/newsreader/opsz.css';
import './base.css';
import './theme-a.css';
import './theme-b.css';
import { boot } from './app.js';

boot();
