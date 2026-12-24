import React from 'react';

interface State {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends React.Component<{ children: React.ReactNode }, State> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error): State {
    return { hasError: true, message: error?.message || 'Unexpected rendering error.' };
  }

  componentDidCatch(error: Error): void {
    console.error('HedgeX Pro ErrorBoundary caught:', error);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen bg-[#080D14] text-[#E8EDF5] flex items-center justify-center p-6">
          <div className="max-w-md w-full bg-[#141F2B] border border-white/10 rounded-lg p-6">
            <h1 className="font-display text-lg font-semibold text-[#E8EDF5]">Terminal Recovery</h1>
            <p className="mt-2 text-sm text-[#8995A5]">
              A view encountered an unexpected error. Your account data remains safely persisted.
            </p>
            <p className="mt-3 text-xs font-num text-[#FF4D5A] break-all">{this.state.message.slice(0, 240)}</p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="mt-5 px-4 py-2 text-sm font-medium rounded-md bg-[#3987FF] text-white hover:bg-[#3987FF]/90 transition-colors"
            >
              Reload Terminal
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
