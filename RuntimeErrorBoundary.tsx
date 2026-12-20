import React from 'react';

// Keep a render or effect failure from clearing the entire game root.
export class RuntimeErrorBoundary extends React.Component<React.PropsWithChildren, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo) {
    console.error('[KitchenMaster] 界面运行错误', error, info.componentStack);
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return <main className="startup-card" role="alert">
      <h1>厨房大师 · 中餐厅</h1>
      <p>界面加载出了问题，请重新进入游戏。</p>
      <button type="button" onClick={() => this.setState({ failed: false })}>重新进入游戏</button>
    </main>;
  }
}
