import React, { Component } from 'react';
import type { ErrorInfo, ReactNode } from 'react';
import ReactDOM from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import App from './App';
import 'leaflet/dist/leaflet.css';
import './styles.css';
import './tailwind.css';
import './styles/quicky.css';
import './styles/quicky-seller.css';
import './styles/city-admin.css';
import './styles/super-admin.css';

interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
  error: Error | null;
}

class RootErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  public state: ErrorBoundaryState = {
    hasError: false,
    error: null,
  };

  public static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { hasError: true, error };
  }

  public componentDidCatch(error: Error, errorInfo: ErrorInfo): void {
    console.error('Unhandled React Error:', error, errorInfo);
  }

  public render(): ReactNode {
    if (this.state.hasError) {
      return (
        <div
          style={{
            minHeight: '100vh',
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '2rem',
            fontFamily: 'Plus Jakarta Sans, Inter, system-ui, sans-serif',
            background: '#F8F9FA',
            color: '#1E1E24',
          }}
        >
          <div
            style={{
              maxWidth: '520px',
              width: '100%',
              background: '#FFFFFF',
              borderRadius: '16px',
              padding: '2.5rem',
              boxShadow: '0 10px 30px rgba(30,30,36,0.08)',
              textAlign: 'center',
              border: '1px solid #E5E7EB',
            }}
          >
            <img
              src="/images/quicky-logo-light.png"
              alt="Quicky"
              style={{ height: '42px', width: 'auto', margin: '0 auto 1rem' }}
            />
            <h1 style={{ fontSize: '1.35rem', fontWeight: 800, color: '#1E1E24', marginBottom: '0.5rem' }}>
              Something went wrong
            </h1>
            <p style={{ fontSize: '0.92rem', color: '#4A4A55', marginBottom: '1.5rem', lineHeight: 1.5 }}>
              A temporary issue occurred while rendering this page.
            </p>
            {this.state.error && (
              <pre
                style={{
                  background: '#F8F9FA',
                  padding: '0.75rem 1rem',
                  borderRadius: '10px',
                  fontSize: '0.78rem',
                  color: '#B91C1C',
                  textAlign: 'left',
                  overflowX: 'auto',
                  marginBottom: '1.5rem',
                  border: '1px solid #FECACA',
                }}
              >
                {this.state.error.message}
              </pre>
            )}
            <div style={{ display: 'flex', gap: '0.75rem', justifyContent: 'center' }}>
              <button
                type="button"
                onClick={() => { window.location.href = '/'; }}
                className="q-btn q-btn-primary"
              >
                Go to Home
              </button>
              <button
                type="button"
                onClick={() => { window.location.reload(); }}
                className="q-btn q-btn-secondary"
              >
                Reload Page
              </button>
            </div>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <RootErrorBoundary>
      <BrowserRouter>
        <App />
      </BrowserRouter>
    </RootErrorBoundary>
  </React.StrictMode>,
);
