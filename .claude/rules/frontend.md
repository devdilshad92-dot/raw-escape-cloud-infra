---
paths:
  - "frontend/**"
---

# Frontend Rules (`/frontend`)

- **Stack:** React 19, Vite, TypeScript, Tailwind CSS, Framer Motion, React Router, Vitest + React Testing Library.
- **Zero-hardcoding:** Storefront and CMS copy, settings, trips, categories, batches, and galleries must load from backend PostgreSQL APIs (`/api/public/*` or `/api/admin/*`) — never hardcode business data.
- **Security:** Keep admin JWT access tokens strictly in memory (`AdminAuthProvider` + `HttpOnly` refresh cookies); never store tokens in `localStorage` or `sessionStorage`. Restrict public `/api/system/*` UI views to availability only.
- **Motion & UX:** Animate only `transform` and `opacity` with Framer Motion and respect `prefers-reduced-motion` (`MotionConfig reducedMotion="user"`). Provide accessible loading, empty, validation, and error states.
- **Verify:** Run `npm run build && npm run lint && npm test -- --run` inside `frontend/`.

