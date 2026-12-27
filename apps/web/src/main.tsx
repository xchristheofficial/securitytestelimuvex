import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router';
import { App } from './App.tsx';
import { startNative } from './lib/native.ts';
import { startPwa } from './lib/pwa.ts';
import { SessionProvider, initTheme } from './lib/session.tsx';
import { Toasts } from './ui/feedback.tsx';
import './styles.css';

initTheme();
startPwa();
void startNative();
// Queries run without a connection too: the API layer then answers from the encrypted copy on the device.
const qc = new QueryClient({ defaultOptions: { queries: { networkMode: 'always', staleTime: 15_000, retry: false }, mutations: { networkMode: 'always' } } });
window.addEventListener('evx-synced', () => void qc.invalidateQueries());
createRoot(document.getElementById('root')!).render(<StrictMode><QueryClientProvider client={qc}><BrowserRouter><SessionProvider><App /></SessionProvider></BrowserRouter><Toasts /></QueryClientProvider></StrictMode>);
