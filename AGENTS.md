# 作業の手引き

読む順: `README.md` → `docs/spec.md` → `docs/design/machines.md`。

- 技術: Babylon.js 9（`@babylonjs/core` を深いパスで読み込む。副作用の import 忘れに注意）、Havok、TypeScript 7、Vite 8。画面は素の DOM。外部の素材は使わない。
- コマンドは README の「開発」。開発サーバーは 5185 番。開発中だけ `window.game` で中を見られる。
- ブランチは `develop` から `t1048/<名>`。`main` へ直接コミットしない。公開リポジトリだが `develop` への push は許可済み（2026-12-30）。
- 台は `src/machines/machine.ts` の約束に従う。メダルの増減は必ず `wallet` を通す。
- 物理は遊んでいる台だけ動かす。
- 自動テストは書かない（ディレクターの方針）。`npm run build` と `npm run shots` で開けることだけ確かめる。
