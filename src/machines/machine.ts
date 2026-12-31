/** 台の共通の約束。1 台 = 1 ファイルで、`export const createXxx: MachineFactory = (ctx) => ({ ... })` を書く。
 *
 *  座標: ctx.root はもう店内に置いてある（移動だけで回転なし）。台はこの中に、床を y = 0、正面（遊ぶ人の側）を -z として作る。
 *  見た目: 動かない物は `const body = kit.node('body', root)` の下に作り、最後に `kit.merge(body)`。動く物は root の下に直接置く。
 *  流れ: 「遊ぶ」→ enter() → 毎フレーム update(dt, input)（物理を使う台は 1/60 秒ごとに fixedUpdate も）→ 「やめる」→ exit()。
 *  メダル: 賭けるときに wallet.spend、結果が決まったらその場ですぐ wallet.earn（演出の後にしない。タブを閉じても失わないため）。 */
import type { Scene } from '@babylonjs/core/scene';
import type { TransformNode } from '@babylonjs/core/Meshes/transformNode';
import type { Kit } from '../world/kit.ts';
import type { Wallet } from '../wallet.ts';
import type { Sound } from '../audio.ts';
import type { Ui } from '../ui.ts';
import type { Physics } from '../physics.ts';
import type { MachineInput } from '../input.ts';
export type { MachineInput };

export type MachineId = 'slot' | 'pusher' | 'ufo' | 'crane' | 'roulette' | 'sweets';
export type V3 = [number, number, number];
/** [キー, 働き]。例: ['← →', '動かす']。3〜4 個までの短い言葉にする（スマホの縦で 2 行に収める） */
export type HelpLine = readonly [string, string];

export interface MachineCtx {
  scene: Scene; root: TransformNode; kit: Kit; wallet: Wallet; sound: Sound; ui: Ui;
  /** 物理。使えるのは physics: true の台の enter() 以降だけ（作るときはまだ読み込まれていない） */
  physics: Physics;
}

/** 寄ったときのカメラ。単位は root の中の m */
export interface PlayCamera {
  /** 横画面での標準の位置。target から見たこの向きのまま、必要な分だけ引く */
  pos: V3;
  target: V3;
  /** target を中心に必ず画面へ収めたい幅と高さ（m）。縦画面や画面のボタンがあるとき、これが入るまで自動で引く */
  w: number; h: number;
}

export interface Machine {
  readonly id: MachineId;
  readonly name: string;
  readonly help: readonly HelpLine[];
  /** 攻略のコツ。1 文 40 字以内で 2〜6 文。あれば「攻略」ボタンが出る（開いている間、台は止まる） */
  readonly guide?: readonly string[];
  /** true なら、初めて遊ぶときに攻略を自動で開く */
  readonly guideFirst?: boolean;
  /** 当たり判定の幅と奥行き。中心は root。hall.ts の SPOTS の最大の大きさを超えない */
  readonly size: { w: number; d: number };
  /** 四角でない台の、歩く人への当たり。中心が root の矩形を重ねる。省くと size の 1 つ */
  readonly walls?: readonly { w: number; d: number }[];
  /** 遊べる面の数。省くと正面（-z）だけ。4 なら、面 k は正面を真上から見て時計回りに 90 度 × k 回した側で、size は w = d にする */
  readonly sides?: number;
  /** 毎フレーム読む。遊んでいる間に書き換えると、カメラがなめらかに追う（爪を追う、結果を見せるなど） */
  camera: PlayCamera;
  /** true なら、main が Havok を読み込んでから enter() を呼び、遊んでいる間だけ物理を進める */
  readonly physics?: boolean;
  /** 遊び始め。side は選ばれた面（sides を省いた台では 0）。camera は、どの面でも正面を -z とした座標で書く（main が面に合わせて回す）。物理の台は 1 回目に体を作り、2 回目からは group.thaw() */
  enter(side: number): void;
  /** 遊んでいる間だけ毎フレーム。dt は秒（最大 0.05）。
   *  input.pressed は押したフレームだけ、input.held は押している間 true。ごく短いタップでも両方が 1 フレームは true になる。
   *  「離したら確定」は、前に押されていて held が false になったことで判断する。
   *  中断（指の取り消し・フォーカス喪失）でも held は false になるので、賭けのように中断で実行したくないことは released で判断する。back は main が処理するので見なくてよい */
  update(dt: number, input: MachineInput): void;
  /** 物理の 1 刻み（1/60 秒）の直前。動く台や爪（kinematic）の速さはここで決める */
  fixedUpdate?(step: number): void;
  /** やめるとき。その場で終わらせる（待たない）。結果が決まる前の賭けは返し、決まった分は払い終える。物理の台は group.freeze()。
   *  タブを閉じるとき・裏に回ったときにも呼ばれる（裏から戻ると、もう一度 enter() が呼ばれる）。続き音（sound.loop）と画面の状態表示は main が片付ける */
  exit(): void;
}
export type MachineFactory = (ctx: MachineCtx) => Machine;
