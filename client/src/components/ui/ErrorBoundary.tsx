import { Component, type ReactNode } from "react";

/**
 * Keeps a broken page from blanking the whole shell.
 *
 * React unmounts the entire tree on an uncaught render error, which took out the
 * navbar too the first time a page threw. Routes are wrapped so the failure is
 * contained and reported instead of leaving an empty screen.
 */
export class ErrorBoundary extends Component<
  { children: ReactNode },
  { error: Error | null }
> {
  state: { error: Error | null } = { error: null };

  static getDerivedStateFromError(error: Error): { error: Error } {
    return { error };
  }

  componentDidCatch(error: Error): void {
    console.error("[ui] page crashed", error);
  }

  render(): ReactNode {
    const { error } = this.state;
    if (!error) return this.props.children;
    return (
      <div className="empty">
        <div style={{ marginBottom: 10 }}>This page hit an error: {error.message}</div>
        <button
          className="btn btn--secondary btn--sm"
          onClick={() => this.setState({ error: null })}
        >
          Try again
        </button>
      </div>
    );
  }
}
