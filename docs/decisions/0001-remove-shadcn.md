# Remove the vendored shadcn components (#286)

- **Status:** decided by the owner, 12 Dec 2026
- **Story:** #286 (decision recorded on the issue: https://github.com/GemsForge/professional-portfolio/issues/286#issuecomment-7646997946)

## Decision
Remove the vendored shadcn layer and everything that only it used. The site keeps one source of components: its own `components/` and the GemsForge site system in Figma (Ltq7jh9XbQjo300xLkXXGw), which already defines Toast, Tooltip and Dialog.

## Why
- Nothing rendered it. The only import outside `components/ui/` was `components/connector-error.tsx`, and nothing imported that.
- It was off-brand: Arial, #171717 and its own colour and radius tokens, not the site-theme tokens.
- `app/globals.css`, which loaded Tailwind and the shadcn base CSS, was not imported by any page, so Tailwind produced no output either.
- Keeping it would mean restyling about 60 components to site-theme tokens before any could be used.

## Options considered
| Option | Result | Build impact |
|---|---|---|
| Remove all (chosen) | One component source; smaller install; no unused CSS pipeline | No change to the shipped site: the client JavaScript is the same size (868,448 bytes) before and after, because no route imported these files. The install shrinks by about 300 MB and PostCSS/Tailwind no longer run |
| Keep as the base of the UI library | Needs a full restyle to site-theme tokens first | None until a component is used. Each one used then adds its packages to the client bundle (for example Radix primitives, `lucide-react`), plus Tailwind output if `globals.css` is loaded |
| Keep a few (Dialog, Tooltip, Sonner) | Same restyle work for those; the site already has its own dialog and toasts | Same as keeping all, limited to those components and their packages (`radix-ui`, `sonner`) |

## What was removed
Sizes are on disk, measured on staging before the removal.

| Files | Size |
|---|---|
| `components/ui/` (61 files), `components/connector-error.tsx`, `hooks/use-mobile.ts`, `lib/utils.ts` (`cn`), `components.json` | 69 source files, about 237 KB in all, including the files below |
| `app/globals.css`, `vendor/shadcn-tailwind-4.13.0.css` and its licence file, `postcss.config.mjs` | (included above) |
| The ESLint override for the vendored files | config only |

| Package | Size in `node_modules` |
|---|---|
| `lucide-react` | 40.8 MB |
| `date-fns` | 27.1 MB |
| `@base-ui/react` | 18.8 MB |
| `recharts` | 9.3 MB |
| `react-day-picker` | 3.5 MB |
| `@hookform/resolvers` | 2.3 MB |
| `react-hook-form` | 2.2 MB |
| `radix-ui` | 1.2 MB |
| `tailwind-merge` | 1.1 MB |
| `tailwindcss` (dev) | 0.9 MB |
| `react-resizable-panels` | 0.6 MB |
| `vaul`, `sonner`, `input-otp`, `cmdk`, `@tailwindcss/postcss` (dev), `embla-carousel-react`, `@shadcn/react`, `tw-animate-css` (dev), `class-variance-authority`, `next-themes`, `clsx` | under 0.2 MB each, about 1 MB together |

With their own dependencies, `node_modules` falls from about 1.15 GB to 0.84 GB.

Kept: `zod` (connector code), `simple-icons` (Dev Wiki and project cards). Studio icons are inline Lucide path data in `lib/studio-icons.ts`, with no package.

## If a component kit is wanted later
Build it in GemsForge/ui on the site-theme tokens, rather than re-vendoring shadcn here.
