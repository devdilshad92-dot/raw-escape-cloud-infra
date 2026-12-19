import '@testing-library/jest-dom/vitest';
import { configure } from '@testing-library/react';

// Lazy route chunks (admin, checkout, pass) are transformed on first import, which can take
// over the default 1s when the whole suite runs in parallel; give findBy*/waitFor room.
configure({ asyncUtilTimeout: 12000 });
