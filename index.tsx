import React from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import { RuntimeErrorBoundary } from './RuntimeErrorBoundary';

const controller = document.createElement('div');
controller.id = 'game-controller';
document.body.appendChild(controller);
createRoot(controller).render(<RuntimeErrorBoundary><App /></RuntimeErrorBoundary>);
