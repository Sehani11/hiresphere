import React from 'react';
import ReactDOM from 'react-dom/client';
import './index.css';
import App from './App';

// Configure Amplify synchronously before React renders, so every component
// that uses Cognito can assume the SDK is ready. Without this, a hard
// refresh races: components mount and call fetchAuthSession() before
// configure() runs → no cached session found → user kicked to /login.
// Static import (not dynamic) so it runs at module load, before render().
import { configureAmplify } from './lib/amplifyConfig';
const IS_LOCAL = !import.meta.env.VITE_PROJECT_ENV || import.meta.env.VITE_PROJECT_ENV === 'local';
if (!IS_LOCAL) configureAmplify();

ReactDOM.createRoot(document.getElementById('root') as HTMLElement).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
