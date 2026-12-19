import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import './index.css';

class ErrorBoundary extends React.Component {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error, info) {
    if (import.meta.env.DEV) {
      console.error('The tracker UI encountered an unexpected error.', {
        error,
        message: error?.message,
        stack: error?.stack,
        componentStack: info?.componentStack,
      });
    }
  }

  render() {
    if (this.state.failed) {
      return <main className="error-boundary"><h1>Something went wrong</h1><p>Your saved records remain safe. Reload to try again.</p><button onClick={() => window.location.reload()}>Reload</button></main>;
    }
    return this.props.children;
  }
}

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <ErrorBoundary><App /></ErrorBoundary>
  </React.StrictMode>
);

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/service-worker.js')
      .catch((error) => console.error('Could not register the tracker service worker.', error));
  });
}