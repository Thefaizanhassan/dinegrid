import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { RouterProvider } from 'react-router/dom';
import { SessionProvider } from './lib/session';
import { watchStackedTables } from './lib/stackTables';
import { router } from './router';
// In this order, and all up front: where the two set the same thing, `styles.css` has the last
// word. Loaded with a page instead, `home.css` would come second and undo it on the 3D floor.
import './home.css';
import './site.css';
import './styles.css';

const root = document.getElementById('root');
if (!root) throw new Error('#root missing');

createRoot(root).render(
  <StrictMode>
    <SessionProvider>
      <RouterProvider router={router} />
    </SessionProvider>
  </StrictMode>,
);

watchStackedTables();
