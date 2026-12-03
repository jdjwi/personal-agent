# Third-party software and assets (board app)

| What | Used for | License |
|---|---|---|
| [Radix UI primitives](https://www.radix-ui.com) (`@radix-ui/react-dialog`, `-dropdown-menu`, `-switch`, `-tabs`) | Accessible dialog, menu, switch, tabs behaviour under `src/ui` | MIT |
| [shadcn/ui](https://ui.shadcn.com) patterns | Structure of the components in `src/ui` (written for this project on top of Radix; no files copied) | MIT |
| [lucide-react](https://lucide.dev) | Icons | ISC |
| [tailwind-merge](https://github.com/dcastil/tailwind-merge) | `cn()` class merging | MIT |
| [Tailwind CSS](https://tailwindcss.com) | Styling (build time) | MIT |
| [React](https://react.dev), [Vite](https://vite.dev) | App runtime and build | MIT |
| [Geist](https://vercel.com/font) | UI font (`public/fonts`) | SIL OFL 1.1 |
| [Pretendard](https://github.com/orioncactus/pretendard) | Hangul font (`public/fonts`) | SIL OFL 1.1 |

**Service logos.** The repository ships no company logos. The board shows each service's own icon at runtime: the agent fetches it from the brand's site (`/api/icon/site/<host>`) or the app's Google Play page (`/api/icon/app/<package>`) and caches it locally. Logos are trademarks of their owners and are used only to label the connection. Earlier versions bundled marks from [simple-icons](https://simpleicons.org) (CC0); that dependency has been removed.

**Design.** Colours, radii and type follow the Flana design tokens (`src/styles/theme.css`), which belong to this project.
