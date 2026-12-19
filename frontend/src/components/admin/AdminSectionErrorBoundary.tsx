import { Component, type ReactNode } from 'react';

interface AdminSectionErrorBoundaryProps {
  /** Changing this key clears the error state (e.g. when switching tabs). */
  resetKey: string;
  children: ReactNode;
}

interface AdminSectionErrorBoundaryState {
  hasError: boolean;
  isChunkError: boolean;
}

function looksLikeChunkError(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  const msg = error.message.toLowerCase();
  return (
    error.name === 'ChunkLoadError' ||
    msg.includes('loading chunk') ||
    msg.includes('failed to fetch dynamically imported module') ||
    msg.includes('importing a module script failed')
  );
}

/**
 * Catches lazy chunk failures and unexpected errors inside an admin section
 * so the shell stays usable and offers a Reload recovery action.
 */
export class AdminSectionErrorBoundary extends Component<
  AdminSectionErrorBoundaryProps,
  AdminSectionErrorBoundaryState
> {
  state: AdminSectionErrorBoundaryState = { hasError: false, isChunkError: false };

  static getDerivedStateFromError(error: Error): AdminSectionErrorBoundaryState {
    return {
      hasError: true,
      isChunkError: looksLikeChunkError(error),
    };
  }

  componentDidUpdate(prevProps: AdminSectionErrorBoundaryProps): void {
    if (this.state.hasError && prevProps.resetKey !== this.props.resetKey) {
      this.setState({ hasError: false, isChunkError: false });
    }
  }

  render() {
    if (!this.state.hasError) {
      return this.props.children;
    }

    return (
      <div
        role="alert"
        className="rounded-2xl border border-rose-200 bg-rose-50 p-6 flex flex-col gap-3 items-start"
      >
        <h2 className="font-headline text-lg font-semibold text-rose-900">
          {this.state.isChunkError
            ? 'This section could not finish loading'
            : 'Something went wrong in this section'}
        </h2>
        <p className="text-sm text-rose-800 max-w-prose">
          {this.state.isChunkError
            ? 'A newer version may have been deployed or your connection dropped. Reload the page to continue.'
            : 'Try opening this section again or reload the page.'}
        </p>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="min-h-[44px] md:min-h-[38px] rounded-xl bg-admin-green-700 px-4 text-sm font-semibold text-white hover:bg-admin-green-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-admin-green-600"
          >
            Reload
          </button>
          <button
            type="button"
            onClick={() => this.setState({ hasError: false, isChunkError: false })}
            className="min-h-[44px] md:min-h-[38px] rounded-xl border border-admin-gray-200 bg-white px-4 text-sm font-semibold text-admin-gray-900 hover:bg-admin-gray-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-admin-green-600"
          >
            Try again
          </button>
        </div>
      </div>
    );
  }
}
