import { Component } from 'react';

/** Catches a page that failed to render or download, so the shell and its navigation survive. */
export default class ErrorBoundary extends Component {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(err) {
    console.error('Page failed:', err);
  }

  render() {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}
