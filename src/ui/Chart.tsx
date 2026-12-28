import { useState } from 'react';
import type { Bucket } from '../core/analysis';
import { CATEGORIES } from '../core/types';
import { catVar } from './category';

interface Props {
  title: string;
  buckets: Bucket[];
  /** 座標軸文字;回傳空字串就不顯示 */
  tick: (b: Bucket, index: number) => string;
  /** 提示框與表格用的完整名稱 */
  name: (b: Bucket) => string;
}

const W = 360;
const H = 210;
const M = { l: 26, r: 6, t: 14, b: 24 };

const num = (n: number) => String(Math.round(n * 10) / 10);

function niceMax(v: number): number {
  if (v <= 2) return 2;
  const p = 10 ** Math.floor(Math.log10(v));
  return [1, 2, 4, 5, 10].map((k) => k * p).find((k) => k >= v)!;
}

/** 上緣圓角、底部平直的長條 */
function topRound(x: number, y: number, w: number, h: number, r: number): string {
  const q = Math.min(r, h, w / 2);
  return `M${x},${y + h}V${y + q}Q${x},${y} ${x + q},${y}H${x + w - q}Q${x + w},${y} ${x + w},${y + q}V${y + h}Z`;
}

export function StackedBars({ title, buckets, tick, name }: Props) {
  const [active, setActive] = useState<number | null>(null);
  const max = niceMax(Math.max(...buckets.map((b) => b.total)));
  const band = (W - M.l - M.r) / buckets.length;
  const bw = Math.min(24, band * 0.68);
  const plot = H - M.t - M.b;
  const y = (v: number) => M.t + plot * (1 - v / max);
  const used = CATEGORIES.filter((c) => buckets.some((b) => b.hours[c] > 0));
  const peak = buckets.reduce((a, b, n) => (b.total > buckets[a].total ? n : a), 0);
  const cur = active !== null ? buckets[active] : null;

  return (
    <figure className="chart">
      <figcaption>{title}<small>單位：小時</small></figcaption>
      <div className="plot">
        <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`${title}，最高為 ${name(buckets[peak])},${num(buckets[peak].total)} 小時`}
          onPointerLeave={() => setActive(null)}>
          {[0, max / 2, max].map((v) => (
            <g key={v}>
              <line x1={M.l} x2={W - M.r} y1={y(v)} y2={y(v)} className={v ? 'grid' : 'axis'} />
              <text x={M.l - 6} y={y(v) + 4} textAnchor="end">{num(v)}</text>
            </g>
          ))}
          {buckets.map((b, n) => {
            const x = M.l + band * n + (band - bw) / 2;
            const parts = used.filter((c) => b.hours[c] > 0);
            let acc = 0;
            return (
              <g key={b.key}>
                {parts.map((c, k) => {
                  const top = y(acc + b.hours[c]);
                  const base = y(acc);
                  acc += b.hours[c];
                  // 每段之間留 2px 底色間隔
                  const h = Math.max(1, base - top - (k ? 2 : 0));
                  return (
                    <path key={c} style={{ fill: catVar(c) }} opacity={active === null || active === n ? 1 : 0.45}
                      d={k === parts.length - 1 ? topRound(x, top, bw, h, 4) : `M${x},${top}h${bw}v${h}h${-bw}Z`} />
                  );
                })}
                {n === peak && b.total > 0 && <text className="val" x={x + bw / 2} y={y(b.total) - 4} textAnchor="middle">{num(b.total)}</text>}
                <text x={x + bw / 2} y={H - 8} textAnchor="middle">{tick(b, n)}</text>
                <rect x={M.l + band * n} y={M.t} width={band} height={plot} fill="transparent"
                  onPointerEnter={() => setActive(n)} onPointerDown={() => setActive(n)} />
              </g>
            );
          })}
        </svg>
        {cur && active !== null && (
          <div className="tip" style={{ left: `${Math.min(74, Math.max(26, ((M.l + band * (active + 0.5)) / W) * 100))}%` }}>
            <b>{name(cur)}:{num(cur.total)} 小時</b>
            {used.filter((c) => cur.hours[c] > 0).map((c) => (
              <span key={c}><i style={{ background: catVar(c) }} />{c} {num(cur.hours[c])}</span>
            ))}
          </div>
        )}
      </div>
      <ul className="legend">
        {used.map((c) => <li key={c}><i style={{ background: catVar(c) }} />{c}</li>)}
      </ul>
      <details>
        <summary>看數字</summary>
        <div className="scroll">
          <table>
            <thead><tr><th scope="col">時間</th>{used.map((c) => <th scope="col" key={c}>{c}</th>)}<th scope="col">合計</th></tr></thead>
            <tbody>
              {buckets.map((b) => (
                <tr key={b.key}><th scope="row">{name(b)}</th>{used.map((c) => <td key={c}>{num(b.hours[c])}</td>)}<td>{num(b.total)}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </figure>
  );
}
