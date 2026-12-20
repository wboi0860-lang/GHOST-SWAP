import { ShieldCheck } from 'lucide-react';
import type { MatchView, PackageStage } from '../types';

interface SwapTrackingMapProps {
  match: MatchView;
}

function stageProgress(stage: PackageStage): number {
  switch (stage) {
    case 'preparing':
      return 0.04;
    case 'leaving':
      return 0.26;
    case 'in_transit':
      return 0.52;
    case 'arrived':
      return 0.96;
  }
}

function stageLabel(stage: PackageStage): string {
  switch (stage) {
    case 'preparing':
      return 'Preparing';
    case 'leaving':
      return 'Leaving';
    case 'in_transit':
      return 'In Transit';
    case 'arrived':
      return 'Arrived';
  }
}

// Quadratic Bezier point helper for clean curved status tracks
function pointOnCurve(
  t: number,
  p0: { x: number; y: number },
  p1: { x: number; y: number },
  p2: { x: number; y: number },
): { x: number; y: number } {
  const oneMinusT = 1 - t;
  return {
    x: oneMinusT * oneMinusT * p0.x + 2 * oneMinusT * t * p1.x + t * t * p2.x,
    y: oneMinusT * oneMinusT * p0.y + 2 * oneMinusT * t * p1.y + t * t * p2.y,
  };
}

export function SwapTrackingMap({ match }: SwapTrackingMapProps) {
  const myT = stageProgress(match.my_package_stage);
  const partnerT = stageProgress(match.partner_package_stage);

  // Left node (Blue = You), Right node (Purple = Other user)
  const youNode = { x: 56, y: 84 };
  const partnerNode = { x: 364, y: 84 };

  // Top arc: Your package moving towards Partner
  const myPkgPos = pointOnCurve(myT, youNode, { x: 210, y: 22 }, partnerNode);
  // Bottom arc: Partner's package moving towards You
  const partnerPkgPos = pointOnCurve(partnerT, partnerNode, { x: 210, y: 146 }, youNode);

  const headline =
    match.escrow_status === 'completed_released'
      ? 'Both packages arrived — Swap complete'
      : match.escrow_status === 'forfeited_refunded'
        ? '7-day timeout refund completed'
        : match.my_package_stage === 'in_transit' || match.my_package_stage === 'leaving'
          ? 'Your package is on the way'
          : match.my_package_stage === 'arrived'
            ? 'Your package arrived'
            : 'Ready to ship — Tap I Shipped when dispatched';

  const escrowLine =
    match.escrow_status === 'completed_released'
      ? 'Paystack $5 Fee Paid · Swap Completed'
      : match.escrow_status === 'forfeited_refunded'
        ? 'Swap Closed'
        : 'Paystack Toll: $5 each ($10 total)';

  return (
    <div className="rounded-2xl bg-[#111018] border border-white/[0.08] p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <ShieldCheck className="w-4 h-4 text-violet-400 shrink-0" />
          <span className="text-sm font-semibold text-white">{headline}</span>
        </div>
        <span className="font-mono-tabular text-xs font-medium text-violet-300">
          {escrowLine}
        </span>
      </div>

      {/* Status-based symbolic Swap Map (zero GPS / zero location coordinates) */}
      <div className="relative rounded-xl bg-[#07070A] border border-white/[0.06] overflow-hidden">
        <svg
          viewBox="0 0 420 168"
          className="w-full h-36 sm:h-40 block"
          role="img"
          aria-label="Status-based swap route between you and your swap partner"
        >
          <defs>
            <pattern id="ghost-grid" width="24" height="24" patternUnits="userSpaceOnUse">
              <path
                d="M 24 0 L 0 0 0 24"
                fill="none"
                stroke="rgba(255,255,255,0.04)"
                strokeWidth="1"
              />
            </pattern>
          </defs>
          <rect width="420" height="168" fill="url(#ghost-grid)" />

          {/* Outbound curve: You -> Partner */}
          <path
            d="M 56 84 Q 210 22 364 84"
            fill="none"
            stroke="rgba(59, 130, 246, 0.35)"
            strokeWidth="2"
            strokeDasharray="4 4"
          />

          {/* Inbound curve: Partner -> You */}
          <path
            d="M 364 84 Q 210 146 56 84"
            fill="none"
            stroke="rgba(168, 85, 247, 0.35)"
            strokeWidth="2"
            strokeDasharray="4 4"
          />

          {/* Blue Dot = You */}
          <circle cx={youNode.x} cy={youNode.y} r="14" fill="rgba(59, 130, 246, 0.16)" />
          <circle cx={youNode.x} cy={youNode.y} r="7" fill="#3B82F6" stroke="#07070A" strokeWidth="2" />
          <text
            x={youNode.x}
            y={youNode.y + 26}
            textAnchor="middle"
            className="fill-blue-300 text-[10px] font-semibold"
          >
            You
          </text>

          {/* Purple Dot = Other User */}
          <circle cx={partnerNode.x} cy={partnerNode.y} r="14" fill="rgba(168, 85, 247, 0.16)" />
          <circle cx={partnerNode.x} cy={partnerNode.y} r="7" fill="#A855F7" stroke="#07070A" strokeWidth="2" />
          <text
            x={partnerNode.x}
            y={partnerNode.y + 26}
            textAnchor="middle"
            className="fill-violet-300 text-[10px] font-semibold"
          >
            {match.partner_swap_number}
          </text>

          {/* Moving Package Dot 1 (Your outbound item) */}
          <g transform={`translate(${myPkgPos.x}, ${myPkgPos.y})`}>
            <circle r="9" fill="rgba(59, 130, 246, 0.25)" />
            <circle r="5" fill="#60A5FA" stroke="#FFFFFF" strokeWidth="1.5" />
          </g>

          {/* Moving Package Dot 2 (Partner inbound item) */}
          <g transform={`translate(${partnerPkgPos.x}, ${partnerPkgPos.y})`}>
            <circle r="9" fill="rgba(168, 85, 247, 0.25)" />
            <circle r="5" fill="#C084FC" stroke="#FFFFFF" strokeWidth="1.5" />
          </g>
        </svg>
      </div>

      {/* Unboxed status legend */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-zinc-400">
        <div className="flex items-center gap-2">
          <span className="inline-block w-2.5 h-2.5 rounded-full bg-blue-500" aria-hidden="true" />
          <span>Your item: {stageLabel(match.my_package_stage)}</span>
        </div>
        <div className="flex items-center gap-2">
          <span className="inline-block w-2.5 h-2.5 rounded-full bg-purple-500" aria-hidden="true" />
          <span>Their item: {stageLabel(match.partner_package_stage)}</span>
        </div>
      </div>
    </div>
  );
}
