const paths = {
  check: "m4 12 5 5L20 6",
  reset: "M3 12a9 9 0 1 0 2.6-6.4L3 8m0-5v5h5",
  up: "M6 18 18 6M6 6h12v12",
  down: "m6 9 6 6 6-6",
  spark: "M10 3c0 6 3 9 9 9-6 0-9 3-9 9 0-6-3-9-9-9 6 0 9-3 9-9ZM19 2v6m-3-3h6",
  chat: "M5 4h14a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H9l-6 4V6a2 2 0 0 1 2-2ZM8 9h8M8 13h5",
  lock: "M6 10h12a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2ZM7 10V7a5 5 0 0 1 10 0v3m-5 4v3",
  receipt: "M3 12l5 5 10-11m-5 10 2 1 7-9",
  clock: "M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0ZM12 7v5l4 2",
  note: "M5 3h10l4 4v14H5V3Zm9 0v5h5M9 12h6m-6 4h4",
  arrow: "M4 12h16m-6-6 6 6-6 6",
  hand: "M4 20v-1a6 6 0 0 1 6-6h2a6 6 0 0 1 6 6v1M14.5 7a3.5 3.5 0 1 1-7 0 3.5 3.5 0 1 1 7 0ZM18 6l2 2 3-4",
  replay: "M4 9V4m0 5h5M4 9a8.5 8.5 0 1 1 0 7",
  chevron: "m9 6 6 6-6 6",
  eye: "M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12Zm13 0a3 3 0 1 1-6 0 3 3 0 1 1 6 0Z",
  box: "m3 7 9-5 9 5v10l-9 5-9-5V7Zm0 0 9 5 9-5m-9 5v10",
  shield: "m12 2 8 3v6c0 6-8 11-8 11S4 17 4 11V5l8-3ZM8 12l3 3 5-6",
};

export type SymbolName = keyof typeof paths;
export function Icon({name, size = 17}: {name: SymbolName; size?: number}) {
  return <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none"
    stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
    <path d={paths[name]} />
  </svg>;
}

export function Mark() {
  return <svg width="32" height="32" viewBox="0 0 32 32" fill="none" aria-hidden="true">
    <path fill="#9bf3c6" d="M3 8a5 5 0 0 1 5-5h16a5 5 0 0 1 5 5v12a5 5 0 0 1-5 5h-9l-8 5v-5a5 5 0 0 1-4-5V8Z"/>
    <path stroke="#103532" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" d="m10 14 4 4 8-9"/>
  </svg>;
}

export function Illustration({row}: {row: number}) {
  return <div className={"art art-" + row} aria-hidden="true">
    <svg width="80" height="92" viewBox="0 0 80 92" fill="none">
      <ellipse cx="41" cy="82" rx="27" ry="4" fill="#234f58" opacity=".12" />
      <g transform="rotate(-9 40 45)">
        {row === 7 ? <>
          <rect x="13" y="8" width="54" height="72" rx="3" fill="#f5fbff" stroke="#364e67" strokeWidth="1.3"/>
          <path d="M14 14h52m-52 59h52" stroke="#9eb7cb" strokeDasharray="1 2"/>
          <path d="M14 55Q28 38 40 52T66 51V72H14" fill="#90c6e9"/>
          <path d="M14 61Q30 75 47 59Q57 50 66 60V72H14" fill="#507bb5"/>
          <circle cx="51" cy="39" r="6" fill="#f6b578"/>
          <text x="20" y="30" fill="#25466b" fontSize="11" fontFamily="Georgia">Rainfall</text>
          <path d="M21 36h16" stroke="#7195b9" strokeWidth="1.5"/>
        </> : <>
          <rect x="30" y="5" width="20" height="15" rx="3" fill="#325e57"/>
          <rect x="19" y="16" width="42" height="65" rx="9" fill="#fcf9ee" stroke="#35655a" strokeWidth="1.4"/>
          <circle cx="40" cy="39" r="12" fill={row === 8 ? "#ebae73" : "#7dc6a5"}/>
          <path d="M27 58h26m-21 6h16" stroke="#51746c" strokeWidth="2"/>
        </>}
      </g>
    </svg>
  </div>;
}
