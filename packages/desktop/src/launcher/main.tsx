import React from 'react';
import {createRoot} from 'react-dom/client';
import LauncherApp from './LauncherApp';
import './launcher.css';
import {installBrowserMenuSuppression} from '../contextMenu';

installBrowserMenuSuppression();
const root = document.getElementById('root');
if (!root) {
    throw new Error('no #root element in launcher.html');
}

createRoot(root).render(<LauncherApp />);
