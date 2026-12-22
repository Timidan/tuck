// Token images published by Montra Composites. Keep quote order from assets().
const icons: Record<string, string> = {
  BEDROCK: 'BEDROCK.png',
  ELON: 'ELON.png',
  COMPUTE: 'COMPUTE.png',
  MEGACAP: 'MEGACAP.png',
  MONTRA: 'MONTRA.png',
  WHYPE: 'WHYPE.svg',
  KNTQ: 'KNTQ.svg',
  wNVDAx: 'wNVDAx.svg',
  wQQQx: 'wQQQx.png',
  wSPYx: 'wSPYx.svg',
  EQMU: 'EQMU.svg',
  EQSPCX: 'EQSPCX.svg',
  EQANT: 'EQANT.svg',
  EQTSLA: 'EQTSLA.svg',
}
export default function Coin({ symbol }: { symbol: string }) {
  if (symbol === 'USDC')
    return (
      <svg className="coin" aria-hidden="true" viewBox="0 0 32 32">
        <circle cx="16" cy="16" r="16" fill="#2775ca" />
        <path
          fill="none"
          stroke="white"
          strokeWidth="2"
          strokeLinecap="round"
          d="M12 5.8a11 11 0 0 0 0 20.4M20 5.8a11 11 0 0 1 0 20.4M16 8v2m0 12v2m4-11c-.5-4-8-4-8 0 0 4 8 2 8 6 0 4-7.5 4-8 0"
        />
      </svg>
    )
  return Object.hasOwn(icons, symbol) ? (
    <img className="coin" alt="" src={'/montra/' + icons[symbol]} />
  ) : null
}
