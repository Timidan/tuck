import { useEffect, useRef } from 'react'

// Three bands share a path at the foot of the page, then separate.
// The ribs run along the flow. Lighting follows the changing curvature.
const fragment = `
precision highp float;
uniform vec2 resolution;
uniform float time;
uniform float scroll;
const vec3 ink = vec3(0.065,0.112,0.59);
const vec3 blue = vec3(0.145,0.247,0.98);
const vec3 sky = vec3(0.57,0.78,1.);
vec3 stream(vec3 under, vec2 p, float center, float width, float phase, float strength){
  float v = (p.y-center)/width;
  if(abs(v)>1.)return under;
  float u = p.x;
  float f = 0.5+0.5*v;
  float twist = sin(4.9*u + phase + v*1.45 - time*.67);
  float ridge = sin(8.4*u - 3.8*v + time*.89+phase);
  float light = clamp(.54+.42*twist+.15*ridge,0.,1.);
  vec3 col = mix(ink,blue,smoothstep(0.,.53,light));
  col = mix(col, sky, smoothstep(.5,1.,light));
  float mesh = (f*0.77 + f*f*0.23) * 48. + .43*sin(phase+f*6.+u*5.-time);
  float wave = cos(mesh * 6.283185);
  float aa = smoothstep(16.,165.,width*resolution.y);
  col *= 1. + .118 * aa * wave;
  col = mix(col,vec3(.83,.92,1.), aa*(.12+.33*light)*smoothstep(.69,1.,wave));
  col = mix(col, vec3(.82,.9,1.),.29*pow(abs(v),7.));
  float edge = 1.-smoothstep(1.-3./(resolution.y*width),1.,abs(v));
  return mix(under,col,edge*strength);
}
void main(){
  vec2 p = gl_FragCoord.xy / resolution;
  float mobile = 1.-smoothstep(.72,1.12,resolution.x/resolution.y);
  float x = p.x;
  float t = time;
  p.y -= scroll * .11 * smoothstep(.32,1.,x);
  float arc = smoothstep(.26,1.19,x);
  float y=-.052+.72*arc+.058*sin(x*5.7+t*.64)+.025*sin(x*11.-t*.85);
  y=mix(y,.2-.02*x +.065*sin(3.9*x+t*.72),mobile);
  float spread = smoothstep(.21,1.22,x);
  float h=.038+spread*.29+.022*sin(6.*x+t*.83);
  float split = .5+.5*cos(6.4*x-t*.9);
  vec3 ground=mix(vec3(.983,.987,1.),vec3(.83,.886,1.),clamp(.38*x+.7*(1.-p.y),0.,1.));
  vec3 base=stream(ground,p,y+.088+.13*spread*split,h*.83+.07,.88,.62);
  base=stream(base,p,y-.088+spread*.07*cos(5.*x+t),h*1.01+.055,2.52,.88);
  base=stream(base,p,y-.041-h*(.28-.75*split),h*(.52+.52*split)+.048,4.52,1.);
  float clearance=mix(.125+.74*smoothstep(.34,.78,x),.44,mobile);
  gl_FragColor=vec4(mix(base,ground,smoothstep(clearance,clearance+.12,p.y)),1.);
}
`

export default function Streams({ paused }: { paused: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const canvas = ref.current!
    const gl = canvas.getContext('webgl', {
      alpha: false,
      antialias: false,
      depth: false,
      powerPreference: 'low-power',
    })
    if (!gl) return
    const program = gl.createProgram()
    if (!program) return
    for (const [type, source] of [
      [gl.VERTEX_SHADER, 'attribute vec2 xy;void main(){gl_Position=vec4(xy,0.,1.);}'],
      [gl.FRAGMENT_SHADER, fragment],
    ] as const) {
      const s = gl.createShader(type)!
      gl.shaderSource(s, source)
      gl.compileShader(s)
      gl.attachShader(program, s)
      gl.deleteShader(s)
    }
    gl.linkProgram(program)
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      gl.deleteProgram(program)
      return
    }
    gl.useProgram(program)
    const buf = gl.createBuffer()
    gl.bindBuffer(gl.ARRAY_BUFFER, buf)
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW)
    const xy = gl.getAttribLocation(program, 'xy')
    gl.enableVertexAttribArray(xy)
    gl.vertexAttribPointer(xy, 2, gl.FLOAT, false, 0, 0)
    const size = gl.getUniformLocation(program, 'resolution')
    const time = gl.getUniformLocation(program, 'time')
    const scroll = gl.getUniformLocation(program, 'scroll')
    const reduce = matchMedia('(prefers-reduced-motion: reduce)')
    let raf = 0,
      last = 0,
      clock = Number(canvas.dataset.time || 0),
      onscreen = false
    function paint(now: number) {
      if (!gl) return
      const moving = !paused && !reduce.matches && onscreen && !document.hidden
      if (!last || now - last >= 1000 / 24 - 1) {
        if (moving && last) clock += Math.min(85, now - last) / 1000
        last = now
        gl.uniform1f(time, clock)
        gl.uniform1f(scroll, reduce.matches || paused ? 0 : Math.min(1, window.scrollY / canvas.clientHeight))
        gl.drawArrays(gl.TRIANGLES, 0, 3)
        if (!canvas.dataset.drawn) canvas.dataset.drawn = 'yes'
      }
      if (moving) raf = requestAnimationFrame(paint)
    }
    function reset() {
      if (!gl) return
      cancelAnimationFrame(raf)
      last = 0
      const w = canvas.clientWidth,
        h = canvas.clientHeight
      if (!w || !h || document.hidden || !onscreen || gl.isContextLost()) return
      const scale = Math.min(devicePixelRatio, 1.4, Math.sqrt(1300000 / (w * h)))
      canvas.width = Math.round(w * scale)
      canvas.height = Math.round(h * scale)
      gl.viewport(0, 0, canvas.width, canvas.height)
      gl.uniform2f(size, canvas.width, canvas.height)
      paint(performance.now())
    }
    const resize = new ResizeObserver(reset)
    const visible = new IntersectionObserver(([entry]) => {
      onscreen = entry.isIntersecting
      reset()
    })
    resize.observe(canvas)
    visible.observe(canvas)
    function lost() {
      cancelAnimationFrame(raf)
      delete canvas.dataset.drawn
      canvas.hidden = true
    }
    canvas.addEventListener('webglcontextlost', lost)
    document.addEventListener('visibilitychange', reset)
    reduce.addEventListener('change', reset)
    return () => {
      canvas.dataset.time = String(clock)
      cancelAnimationFrame(raf)
      resize.disconnect()
      visible.disconnect()
      document.removeEventListener('visibilitychange', reset)
      reduce.removeEventListener('change', reset)
      canvas.removeEventListener('webglcontextlost', lost)
      gl.deleteBuffer(buf)
      gl.deleteProgram(program)
    }
  }, [paused])
  return (
    <div className="streams" aria-hidden="true">
      <canvas ref={ref} />
    </div>
  )
}
