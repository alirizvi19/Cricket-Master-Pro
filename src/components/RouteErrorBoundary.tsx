import React from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { AlertCircle, LayoutDashboard, RefreshCw } from 'lucide-react';
import { clearChunkReloadGuard, isDynamicImportError, isScoringSaveInProgress } from '../lib/lazyWithRetry';

interface RouteErrorBoundaryInnerProps {
  children: React.ReactNode;
  resetKey: string;
  onGoToDashboard: () => void;
}

interface RouteErrorBoundaryState {
  hasError: boolean;
  error: unknown;
}

class RouteErrorBoundaryInner extends React.Component<
  RouteErrorBoundaryInnerProps,
  RouteErrorBoundaryState
> {
  state: RouteErrorBoundaryState = {
    hasError: false,
    error: null,
  };

  static getDerivedStateFromError(error: unknown): RouteErrorBoundaryState {
    return { hasError: true, error };
  }

  componentDidUpdate(prevProps: RouteErrorBoundaryInnerProps) {
    if (this.state.hasError && prevProps.resetKey !== this.props.resetKey) {
      this.setState({ hasError: false, error: null });
    }
  }

  componentDidCatch(error: unknown) {
    console.error('Route failed to render:', error);
  }

  handleTryAgain = () => {
    const isChunkError = isDynamicImportError(this.state.error);
    if (isChunkError && !isScoringSaveInProgress()) {
      clearChunkReloadGuard();
      window.location.reload();
      return;
    }
    this.setState({ hasError: false, error: null });
  };

  handleGoToDashboard = () => {
    this.setState({ hasError: false, error: null });
    this.props.onGoToDashboard();
  };

  render() {
    if (!this.state.hasError) {
      return this.props.children;
    }

    const isChunkError = isDynamicImportError(this.state.error);

    return (
      <div className="min-h-[calc(100vh-128px)] flex items-center justify-center px-4 py-12">
        <div
          role="alert"
          className="w-full max-w-md bg-bg-secondary border border-border-main rounded-xl p-6 sm:p-8 text-center"
        >
          <div className="w-12 h-12 mx-auto mb-4 rounded-xl bg-brand-muted border border-brand-border flex items-center justify-center text-brand">
            <AlertCircle size={24} aria-hidden="true" />
          </div>
          <h1 className="text-xl font-bold text-text-primary mb-2">
            Page failed to load
          </h1>
          <p className="text-sm text-text-secondary mb-6">
            {isChunkError
              ? 'This page could not load right now. Check your connection or refresh to get the latest version.'
              : 'Something went wrong while loading this page. Please try again.'}
          </p>
          <div className="flex flex-col sm:flex-row gap-3 justify-center">
            <button
              type="button"
              onClick={this.handleTryAgain}
              className="min-h-[44px] inline-flex items-center justify-center gap-2 px-5 bg-brand hover:bg-brand-hover text-black font-semibold text-sm rounded-lg transition-colors"
            >
              <RefreshCw size={16} aria-hidden="true" />
              Try again
            </button>
            <button
              type="button"
              onClick={this.handleGoToDashboard}
              className="min-h-[44px] inline-flex items-center justify-center gap-2 px-5 bg-bg-elevated hover:bg-bg-surface text-text-primary border border-border-strong font-medium text-sm rounded-lg transition-colors"
            >
              <LayoutDashboard size={16} aria-hidden="true" />
              Go to dashboard
            </button>
          </div>
        </div>
      </div>
    );
  }
}

export default function RouteErrorBoundary({ children }: { children: React.ReactNode }) {
  const location = useLocation();
  const navigate = useNavigate();

  return (
    <RouteErrorBoundaryInner
      resetKey={location.pathname}
      onGoToDashboard={() => navigate('/dashboard')}
    >
      {children}
    </RouteErrorBoundaryInner>
  );
}
