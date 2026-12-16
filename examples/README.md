# Examples

Build the package once from the repository root, then install and run an example:

```bash
npm install && npm run build      # in the repository root
cd examples/vite-react            # or examples/nextjs, examples/express
npm install
npm run dev
```

| Example | Shows |
| --- | --- |
| `vite-react` | Components and hooks from folders, React hooks from the preset, no imports in `main.tsx` |
| `nextjs` | App Router with Turbopack (`npm run build`) and webpack (`npm run build:webpack`), a client component with `'use client'`, a route handler |
| `express` | `node --import @ahmadghouri/auto-import/register`: TypeScript, ES modules and an old CommonJS file side by side |
