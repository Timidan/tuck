import { useState, useEffect, type ReactNode } from 'react'
import { RAMPS, type Hue } from './palette'
import cssTokens from './palette.module.css?raw'
import candidates from './marks.json'
import word from '../brand.json'
import Coin from '../Coin'
import { quoteLive, liveBaskets } from '../montra'
import { formatUnits } from 'viem'
import './studio.css'

type Guide = {el:'circle',cx:number,cy:number,r:number} | {el:'rect',x:number,y:number,width:number,height:number} | {el:'line',x1:number,x2:number,y1:number,y2:number}
type Mark = Omit<typeof candidates[number],'guides'> & {guides:Guide[]}
const marks = candidates as Mark[]
type Drawing = {mark: Mark, main?: string, part?: string}
const {blue, coral, neutral, green, amber, red} = RAMPS
const ink = neutral[900], surface = neutral[50], cobalt = blue[600], accent = coral[500]
const primary = { main:cobalt, part:accent }
const grades = [
  [cobalt, blue[700], blue[800], '#ffffff'],
  [ink, neutral[700], neutral[800], surface],
  [blue[100], blue[200], blue[300], blue[900]],
  [coral[100], coral[200], coral[300], coral[950]],
]
const chapters = [
  ['Introduction', 'One payout can hold several tokens.', 0, ['The idea', 'What we stand for']],
  ['Logo', 'Leave room between each part of the symbol.', 2, ['Candidates', 'Motion', 'Construction', 'Logos', 'Sizes', 'In use', 'Misuse']],
  ['Colour', 'Use blue for actions and coral for the mark.', 3, ['Palette', 'Proportion', 'Accessible pairs', 'Roles']],
  ['Type', 'Make each amount easy to compare.', 1, ['Typeface', 'Scale', 'Figures']],
  ['Backgrounds', 'Keep transaction details on white.', 2, ['Principles', 'Colour studies', 'Token amounts']],
  ['Product', 'Track what a basket holds.', 0, ['Basket quotes', 'Parts', 'Screens']],
  ['Voice', 'Write to someone you know.', 3, ['Key lines', 'Word choice']],
  ['Applications', 'Keep Tuck recognisable at every size.', 1, ['App icon', 'Link preview', 'Banner']],
  ['Downloads', 'Take the mark and colours with you.', 0, ['Logo files', 'Colour tokens']],
] as const
const slug = (s: string) => s.toLowerCase().replaceAll(' ', '-')
const getRoute = () => {
  const p = new URLSearchParams(location.search)
  return {
    index: Math.max(0, chapters.findIndex(([name]) => slug(name) === p.get('ch'))),
    mark: marks.find(m => m.slug === p.get('mark')) ?? marks[0]
  }
}

function Paths({mark, main = 'currentColor', part = main}: Drawing) {
  return <><path d={mark.main} fill={main}/><path d={mark.part} fill={part}/></>
}

function MarkSymbol({size = '1em', ...art}: Drawing & {size?: number|string}) {
  return <svg width={size} height={size} viewBox={art.mark.viewBox} aria-hidden="true"><Paths {...art}/></svg>
}

function Lockup(art: Drawing) {
  return <svg className="br-wordmark" role="img" aria-label="Tuck" viewBox={word.box} fill="currentColor">
    <Paths {...art}/>{word.letters.map(d=><path key={d} d={d}/>)}
  </svg>
}

function Crop({mark, grade, children}: Drawing & {grade:number, children?:ReactNode}) {
  const [background, main, part, color] = grades[grade]
  return <div className="br-crop" style={{background,color}}>
    <MarkSymbol mark={mark} main={main} part={part} size="84%"/>{children}
  </div>
}

function Section({title, text, children}: {title:string, text:string, children:ReactNode}) {
  return <section className="br-section" id={slug(title)}>
    <header><h2>{title}</h2><p>{text}</p></header>{children}
  </section>
}
function Lines({rows}: {rows:[string,ReactNode][]}) {
  return <dl className="br-lines">{rows.map(([term,value]) => <div key={term}><dt>{term}</dt><dd>{value}</dd></div>)}</dl>
}
function Select({values,index,choose}: {values:string[],index:number,choose:(n:number)=>void}) {
  return <div className="br-select">{values.map((s,i)=><button key={s} aria-pressed={index===i} onClick={()=>choose(i)}>{s}</button>)}</div>
}

function TokenAmounts({index=0}:{index?:number}) {
  const [quote,setQuote]=useState<Awaited<ReturnType<typeof quoteLive>>>()
  const [failed,setFailed]=useState(false)
  useEffect(()=>{
    let active=true
    quoteLive(index,10n**18n).then(result=>{if(active)setQuote(result)}).catch(()=>{if(active)setFailed(true)})
    return ()=>{active=false}
  },[index])
  if (!quote) return <p>{failed?'Montra quote unavailable.':'Reading Montra…'}</p>
  return <>
    <strong>1 {quote.basket.symbol}</strong>
    <dl className="br-amounts">{quote.basket.assets.map(({symbol,decimals},i)=>
      <div key={symbol}><dt><Coin symbol={symbol}/>{symbol}</dt><dd>{formatUnits(quote.values[i],decimals)}</dd></div>
    )}</dl>
    <small>Elysium block {quote.blockNumber.toLocaleString('en-US')}</small>
  </>
}

function Introduction({mark}:Drawing) {
  return <>
    <Section title="The idea" text="One basket gives each recipient a choice between shares and all the tokens inside.">
      <div className="br-preview"><div className="br-preview-head"><Lockup mark={mark} {...primary}/><span>Redemption preview</span></div>
      <div className="br-amount-sample"><TokenAmounts/></div></div>
    </Section>
    <Section title="What we stand for" text="Show the amount, the recipient and the claim deadline together.">
      <Lines rows={[
        ['Exact amounts','Each recipient gets a fixed number of shares.'],
        ['Choice','Keep the shares or redeem them for the underlying tokens.'],
        ['A clear deadline','After the deadline the sender can reclaim any unclaimed shares.'],
      ]}/>
    </Section>
  </>
}

function Construction({mark}: Drawing) {
  const [layers,setLayers] = useState([true,false,true])
  const pad = mark.clearspace
  const edge = 8 - pad
  const extent = Math.max(50-edge,...mark.guides.map(g=>{
    if(g.el==='circle') return Math.max(Math.abs(g.cx-50), Math.abs(g.cy-50))+g.r
    const corners = g.el==='rect' ? [g.x,g.y,g.x+g.width,g.y+g.height] : [g.x1,g.x2,g.y1,g.y2]
    return Math.max(...corners.map(n=>Math.abs(n-50)))
  })) + 7
  return <>
    <div className="br-layers">{['Geometry','Grid','Clearspace'].map((label,i)=>
      <label key={label}><input type="checkbox" checked={layers[i]} onChange={()=>setLayers(layers.map((v,j)=>i===j?!v:v))}/>{label}</label>)}
    </div>
    <div className="br-board">
      <svg viewBox={[50-extent,50-extent,2*extent,2*extent].join(' ')} width="100%" height="100%" role="img" aria-label={mark.rule}>
        <defs><pattern id="br-grid" width="4" height="4" patternUnits="userSpaceOnUse"><path d="M4 0H0V4" fill="none" stroke={neutral[400]} strokeWidth=".25"/></pattern></defs>
        {layers[1] && <rect x={50-extent} y={50-extent} width={extent*2} height={extent*2} fill="url(#br-grid)"/>}
        <Paths mark={mark} main={cobalt}/>
        {layers[0] && <g fill="none" stroke={accent} strokeWidth=".55">{mark.guides.map(({el,...props},i)=>{
          const Tag = el as 'circle'|'rect'|'line'
          return <Tag {...props} key={i}/>
        })}</g>}
        {layers[2] && <g fill="none" stroke={ink} strokeWidth=".35" strokeDasharray="2 1">
          <rect x={edge} y={edge} width={100-edge*2} height={100-edge*2}/><rect x="8" y="8" width="84" height="84"/>
        </g>}
      </svg>
    </div>
  </>
}

function Logo({mark,pick}: Drawing & {pick:(m:Mark)=>void}) {
  const [replay,setReplay] = useState(0)
  return <>
    <Section title="Candidates" text="Choose a mark to see it across every chapter and in the app.">
      <div className="br-candidates">{marks.map(m=>
        <button key={m.slug} onClick={()=>pick(m)} aria-pressed={m===mark}>
          <MarkSymbol mark={m} size={94}/><b>{m.name}</b><span>{m.idea}</span>
        </button>)}</div>
    </Section>
    <Section title="Motion" text={mark.motion}>
      <div className="br-replay" data-mark={mark.slug}><svg key={mark.slug+replay} width="150" height="150" viewBox={mark.viewBox} fill="currentColor" aria-hidden="true">
        {mark.main.split(/(?=M)/).map(d=><path key={d} d={d}/>)}
        <path d={mark.part}/>
      </svg><button onClick={()=>setReplay(replay+1)}>Replay</button></div>
    </Section>
    <Section title="Construction" text={mark.rule+' Leave '+mark.clearspace+' units of clear space on every side.'}><Construction mark={mark}/></Section>
    <Section title="Logos" text="Use blue and coral on white. Choose a single colour for tinted backgrounds.">
      <div className="br-logos">{[['#ffffff',ink],[cobalt,'#ffffff'],[blue[100],cobalt],[ink,surface]].map(([background,color],i)=>
        <div style={{background,color}} key={background}><Lockup mark={mark} {...(i===0?primary:{})}/><MarkSymbol mark={mark} {...(i===0?primary:{})}/></div>)}</div>
    </Section>
    <Section title="Sizes" text={'Keep the symbol at least '+mark.minSize+' px wide. Give it more space on an app tile.'}>
      <div className="br-sizes">{[16,24,32,48,80,160].map(n=><div key={n}><MarkSymbol mark={mark} size={n}/>{n} px</div>)}</div>
    </Section>
    <Section title="In use" text="Keep Tuck left aligned. Name the protocol separately.">
      <div className="br-nav"><Lockup mark={mark} {...primary}/><span>Send</span><span>Payouts</span><span>Wallet</span><span>How it works</span></div>
      <div className="br-nav"><Lockup mark={mark} {...primary}/><span>Powered by Montra</span></div>
    </Section>
    <Section title="Misuse" text="Keep the original proportions, angle, colour and solid fill.">
      <div className="br-errors">{['Stretch','Tilt','Recolour','Outline'].map(s=><div key={s}><MarkSymbol mark={mark} size={72}/>Don’t {s.toLowerCase()}</div>)}</div>
    </Section>
  </>
}

const rgb = (hex:string) => [1,3,5].map(offset=>parseInt(hex.slice(offset,offset+2),16))
function luminance(hex:string) {
  const [r,g,b] = rgb(hex).map(v=>v/255).map(c=>c<=.04045?c/12.92:((c+.055)/1.055)**2.4)
  return r*.2126+g*.7152+b*.0722
}
function ratio(a:string,b:string) {
  const x=luminance(a),y=luminance(b)
  return (Math.max(x,y)+.05)/(Math.min(x,y)+.05)
}
function swatch(background:string) {
  return {background,color:ratio(ink,background)>ratio('#ffffff',background)?ink:'#ffffff'}
}
const roles: [string,Hue,50|500|600|700|900,string][] = [
  ['Surface','neutral',50,'Page background'],['Ink','neutral',900,'Body text and amounts'],
  ['Blue','blue',600,'Primary actions and links'],['Coral','coral',500,'Brand accent'],
  ['Claimed','green',700,'Shares kept or redeemed'],['Waiting','amber',700,'Unclaimed'],['Error','red',700,'Needs attention'],
]
function Colour() {
  const [selected,choose]=useState(2)
  const [,hue] = roles[selected]
  return <>
    <Section title="Palette" text="Choose a swatch to inspect its scale. Reserve coral for the logo.">
      <div className="br-palette">{roles.map(([label,h,n],i)=>{
        const hex=RAMPS[h][n]
        return <button key={label} aria-pressed={i===selected} onClick={()=>choose(i)} style={swatch(hex)}><b>{label}</b>{hex}<span>RGB {rgb(hex).join(' ')}</span></button>
      })}</div>
      <div className="br-ramp">{Object.entries(RAMPS[hue]).map(([level,hex])=><div key={level} style={swatch(hex)}><b>{level}</b>{hex}</div>)}</div>
    </Section>
    <Section title="Proportion" text="Use a light page background and dark type. Limit the accent to small details.">
      <div className="br-ratio">{[70,15,12,3].map((n,i)=><div key={n} title={roles[i][0]+' '+n+'%'} style={{background:RAMPS[roles[i][1]][roles[i][2]],width:n+'%'}}/>)}</div>
      <p>Surface 70% · Ink 15% · Blue 12% · Coral 3%</p>
    </Section>
    <Section title="Accessible pairs" text="Use a contrast of at least 4.5 to 1 for ordinary text.">
      <div className="br-pairs">{[...roles.filter(([,h,n])=>h!=='coral'&&n!==50).flatMap(([name,h,n])=>
        [[RAMPS[h][n],surface,name+' on the page'],[RAMPS[h][n],'#ffffff',name+' on white']]),['#ffffff',cobalt,'White on blue'],[surface,ink,'Surface on ink']].map(([color,background,label])=>
        <div key={label} style={{color,background}}>{label}<b>{ratio(color,background).toFixed(2)} ∶ 1</b></div>)}</div>
    </Section>
    <Section title="Roles" text="Spell out every state so it remains legible in black and white.">
      <Lines rows={roles.map(([name,h,n,role])=>[name,<>{role}<small>{h} {n}</small></>])}/>
    </Section>
  </>
}

function Type() {
  return <>
    <Section title="Typeface" text="Use Instrument Sans throughout. Close the tracking on headlines and leave amounts at their natural width.">
      <div className="br-type">Team<br/>payouts</div>
    </Section>
    <Section title="Scale" text="Let size separate the value of a payout from the details around it.">
      <Lines rows={[[64,'New payout'],[40,'1 BEDROCK'],[24,'Recipient'],[16,'Claim deadline'],[13,'Sender']].map(([size,text],i)=>[size+' px',<span style={{fontSize:'min('+size+'px, 9cqi)',fontWeight:i<3?650:500}}>{text}</span>])}/>
    </Section>
    <Section title="Figures" text="Right align amounts and use tabular figures wherever values change.">
      <div className="br-tabular"><TokenAmounts/></div>
    </Section>
  </>
}

function Backgrounds({mark}:Drawing) {
  return <>
    <Section title="Principles" text="Use the enlarged mark for brand materials. Keep payout details on a plain background.">
      <Lines rows={[['Crop','Keep enough of the symbol visible to recognise its shape.'],['Contrast','Keep the symbol close in tone to its background.'],['Reading','Leave a clear margin around the text.']]}/>
    </Section>
    <Section title="Colour studies" text="Use two shades from a single colour scale for the symbol.">
      <div className="br-grades">{grades.map((_,i)=><Crop key={i} mark={mark} grade={i}/>)}</div>
    </Section>
    <Section title="Token amounts" text="Separate tokens with a fine rule. Show the full redemption estimate for one BEDROCK share.">
      <div className="br-amount-sample"><TokenAmounts/></div>
    </Section>
  </>
}

const examples = [
  ['Unclaimed',amber[700],'Claim before the deadline.'],
  ['Kept shares',green[700],'The shares stay intact.'],
  ['Redeemed',green[700],'The recipient receives each underlying token.'],
  ['Expired',amber[700],'The sender can reclaim unclaimed shares.'],
  ['Returned',green[700],'Unclaimed shares go back to the sender.'],
  ['Quote unavailable',red[700],'Check the connection and try again.'],
]
function Product({mark}:Drawing) {
  const [view,setView] = useState(0)
  const [example,setExample] = useState(0)
  const [screen,setScreen] = useState(0)
  const [status,color,message] = examples[example]
  const url = '/?mark='+mark.slug+['','#send','#wallet'][screen]
  return <>
    <Section title="Basket quotes" text="Show the exact redemption estimate and its source block.">
      <Select values={liveBaskets.map(b=>b.name)} index={view} choose={setView}/>
      <div className="br-amount-sample"><TokenAmounts index={view} key={view}/></div>
    </Section>
    <Section title="Parts" text="Use blue for the next action. Keep both claim options visible.">
      <div className="br-samples">
        <div><span>Review payout</span><span>Fund payout</span></div>
        <div><span>Keep as shares</span><span className="br-secondary">Redeem for tokens</span></div>
        <label>Example state <select value={example} onChange={e=>setExample(Number(e.target.value))}>
          {examples.map(([name],i)=><option key={name} value={i}>{name}</option>)}
        </select></label>
        <p aria-live="polite"><b style={{color}}>{status}</b> {message}</p>
      </div>
    </Section>
    <Section title="Screens" text="Try the app at phone size. Open a full view to follow the same flow on desktop.">
      <Select values={['Home','Plan','Wallet']} index={screen} choose={setScreen}/>
      <div className="br-phone"><iframe key={url} src={url} title="Tuck on a phone"/><a href={url} target="_blank" rel="noreferrer">Open full view</a></div>
    </Section>
  </>
}

function Voice() {
  return <>
    <Section title="Key lines" text="Say who can act, how much they can claim and when the claim expires.">
      <Lines rows={[['Tagline','One payout, multiple tokens.'],['Headline','Pay your team in one basket.'],['Alert','Check the claim deadline.'],['Empty state','No payouts yet.']]}/>
    </Section>
    <Section title="Word choice" text="Use everyday verbs for actions and exact names for assets.">
      <Lines rows={[
        ['Name the action',<>Redeem for tokens<del>Execute redemption</del></>],
        ['Use a deadline',<>Claim within 7 days<del>Act now</del></>],
        ['Keep the unit',<>1 BEDROCK<del>One share</del></>],
      ]}/>
    </Section>
  </>
}

function Applications({mark}:Drawing) {
  return <>
    <Section title="App icon" text="Keep every part of the symbol visible in a round crop.">
      <div className="br-icons">{[cobalt,ink,surface].map(background=><div key={background} style={swatch(background)}><MarkSymbol mark={mark} size="65%"/></div>)}</div>
    </Section>
    <Section title="Link preview" text="Keep recipient details and amounts out of public link previews.">
      <div className="br-share"><Lockup mark={mark}/><strong>Team<br/>payouts</strong><MarkSymbol mark={mark} size="46%"/></div>
    </Section>
    <Section title="Banner" text="Keep the headline clear of the enlarged symbol.">
      <div className="br-banner"><MarkSymbol mark={mark} size="102%" part={accent}/><Lockup mark={mark}/><strong>Pay your<br/>team.</strong></div>
    </Section>
  </>
}

function Downloads({mark}:Drawing) {
  const [copy,setCopy] = useState('Copy CSS')
  return <>
    <Section title="Logo files" text={'Download '+mark.name+' as an SVG. All text is outlined, so the file works without a font.'}>
      <div className="br-files">{[ink,cobalt,ink,'#ffffff'].flatMap((color,i)=>[false,true].map(lockup=>{
        const label=(lockup?'Lockup':'Symbol')+' in '+['colour','blue','ink','white'][i]
        const paths=lockup?[mark.main,mark.part,...word.letters]:[mark.main,mark.part]
        const inks = i===0?[cobalt,accent]:[]
        const svg='<svg xmlns="http://www.w3.org/2000/svg" viewBox="'+(lockup?word.box:mark.viewBox)+'" fill="'+color+'">'+paths.map((d,j)=>'<path fill="'+(inks[j]??color)+'" d="'+d+'"/>').join('')+'</svg>'
        return <a key={label} href={'data:image/svg+xml;charset=utf-8,'+encodeURIComponent(svg)} download={'tuck-'+mark.slug+'-'+slug(label)+'.svg'}><span style={{color,background:i===3?ink:surface}}>{lockup?<Lockup mark={mark} main={inks[0]} part={inks[1]}/>:<MarkSymbol mark={mark} main={inks[0]} part={inks[1]}/>}</span>{label} ↓</a>
      }))}</div>
    </Section>
    <Section title="Colour tokens" text="Copy the scales into a stylesheet.">
      <button className="br-copy" onClick={async()=>{try{await navigator.clipboard.writeText(cssTokens); setCopy('Copied')}catch{setCopy('Select the text below to copy')}}}>{copy}</button>
      <pre>{cssTokens}</pre>
    </Section>
  </>
}

export default function Studio() {
  const [{index,mark},setRoute] = useState(getRoute)
  const [name,rule,grade,sections] = chapters[index]
  useEffect(()=>{
    const restore=()=>setRoute(getRoute())
    addEventListener('popstate',restore)
    return ()=>removeEventListener('popstate',restore)
  },[])
  useEffect(()=>{
    document.title='Tuck · '+name+' · Brand guide'
    const active=document.querySelector('.br-rail button[aria-current]')
    if(matchMedia('(max-width:940px)').matches) active?.scrollIntoView({block:'nearest',inline:'center'})
  },[index])
  const go = (i:number,m:Mark)=>{
    history.pushState(null,'','?ch='+slug(chapters[i][0])+'&mark='+m.slug)
    if(i!==index || m===mark) window.scrollTo(0,0)
    setRoute({index:i,mark:m})
  }
  const Page = [Introduction,Logo,Colour,Type,Backgrounds,Product,Voice,Applications,Downloads][index]
  return <div className="br-studio">
    <aside className="br-rail">
      <a href={'/?mark='+mark.slug} title="Open Tuck"><Lockup mark={mark} {...primary}/> <span>Open app</span></a>
      <nav aria-label="Brand chapters">{chapters.map(([label,,g],i)=><div key={label}>
        <button aria-current={index===i?'page':undefined} onClick={()=>go(i,mark)}><Crop mark={mark} grade={g}/>{label}</button>
        {index===i&&<div>{sections.map(section=><a href={'#'+slug(section)} key={section}>{section}</a>)}</div>}
      </div>)}</nav>
    </aside>
    <main className="br-main">
      <Crop mark={mark} grade={grade}><h1 style={{fontSize:name.length>8?'11cqi':'15cqi'}}>{name}</h1><p>{rule}</p></Crop>
      <Page mark={mark} pick={(m:Mark)=>go(index,m)}/>
      <footer><button onClick={()=>go((index+1)%chapters.length,mark)}>{chapters[(index+1)%chapters.length][0]} →</button></footer>
    </main>
  </div>
}
