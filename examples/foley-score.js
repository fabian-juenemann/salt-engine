import {ScoreEditor,ScoreImportError} from '../engine/score-editor.js';
export {ScoreImportError as ImportError,trackCost as cost,trackLevel as level} from '../engine/score-editor.js';
export {waveformPeaks as envelope} from '../engine/audio-scope.js';
export {clamp as bound} from '../engine/math.js';

export const seconds=12,limit=24*1024**2;
export const modes=[
  {id:'rain',name:'Regenfahrt',line:'Von der nassen Straße ins Cockpit.',tracks:[
    ['rain-window','Fensterregen',0,12,.87,0,0,.24,.68,[[.25,1],[.29,.34],[1,.55]]],
    ['car-pass-near','Vorbeifahrt',.09,5.39,.8,-.98,.96,.08,.72,[[.35,1],[.64,.77],[.7,.1]]],
    ['car-door-close-inside','Autotür',3.24,.34,.83,-.47],
    ['car-engine-start','Zündung',3.76,2.52,.8,-.04],
    ['car-cabin-idle','Leerlauf',5.49,6.51,.85,.07,0,.51,.75],
    ['car-cabin-rev','Gas geben',6.58,5.42,.84,.12,-.07,.42,.71]
  ]},
  {id:'wood',name:'Am Waldbach',line:'Über raschelndes Laub zieht ein Gewitter auf.',tracks:[
    ['forest-birds','Waldvögel',0,12,.95,-.12,.31,.35,.82,[[.47,1],[.69,.55]]],
    ['water-trickle','Waldbach',0,12,.4,.82,-.3,.25,.64,[[.28,1],[.42,2],[.62,1.8]]],
    ['step-leaves-01','Laub',1.08,.376,.8,-.43],
    ['step-leaves-02','Zweiter Schritt',1.65,.43,.7,-.18],
    ['wood-crack-01','Zweig',2.24,.17,.66,-.16],
    ['water-splash-03','Spritzer',3.84,1.10,.8,.42],
    ['distant-thunder','Donner',6.77,4.28,.97,-.72,.24,.06,.24]
  ]},
  {id:'sea',name:'Abend am Meer',line:'Auf dem alten Steg, zwischen Brandung und Möwen.',tracks:[
    ['baltic-surf','Brandung',0,12,1,0,0,.48,.89],
    ['coastal-birds','Küstenvögel',.32,11.68,.7,.25,-.19,.7,.92],
    ['step-wood-01','Holzdielen',1.12,.58,.65,-.55],
    ['step-wood-02','Zweiter Schritt',1.72,.54,.62,-.17],
    ['wood-creak','Steg',2.45,.37,.53,.27],
    ['water-slosh','Wellen am Steg',3.78,8.09,.84,.64,-.25,.84,.78],
    ['bell-small','Glocke',8.37,.42,.48,.6]
  ]},
  {id:'new',name:'Eigene Szene',line:'Wähle eine Aufnahme und füge sie mit + hinzu.',tracks:[]}
];
const editor=new ScoreEditor({seconds,bytes:limit,maxTracks:12});
export const createTrack=editor.create.bind(editor),edit=editor.edit.bind(editor),scoreData=editor.data.bind(editor);
export function preset(mode,catalog){
  return mode.tracks.map(([sound,title,time,duration,gain,pan,to=pan,fadeIn=.002,fadeOut=.006,curve],i)=>{
    const row=catalog.get(sound);
    if(!row)throw Error('Aufnahme fehlt · '+sound);
    const track={...createTrack(row,'clip-'+(i+1),time),title,duration,gain,pan,to,fadeIn,fadeOut,curve};
    return edit(track,'duration',duration,catalog)
  })
}
const messages={
  object:'Objekt erwartet.',fields:'Unbekanntes Feld. Erlaubt sind',number:'Zahl im Bereich',
  size:'Maximal 48 Ki Zeichen als JSON.',json:'Ungültiges JSON. Zeichen',seconds:'Erwartete Dauer in Sekunden',
  lists:'Nur eine Liste mit cues oder sounds verwenden.',tracks:'Erwartete Anzahl an Spuren',
  id:'1 bis 96 Buchstaben, Ziffern, _ oder -.',duplicate:'Spurkennung ist schon belegt.',
  local:'Lokale Kennung wie sound/rain-window erwartet.',missing:'Keine passende Aufnahme in der Bibliothek.',
  bytes:'Diese Aufnahme überschreitet die 24 MiB für den Mix.',loop:'true oder false erwartet.',
  keys:'Bis zu 16 Pegelwerte und ein abschließendes Panorama erwartet.',
  order:'Zeitpunkte müssen nach null beginnen und streng ansteigen.',
  empty:'gain oder pan ergänzen.',pan:'Den Panoramawert am Ende der Spur setzen.'
};
export function importScore(text,catalog,rate){
  try{return editor.parse(text,catalog,rate)}
  catch(e){
    if(e instanceof ScoreImportError){
      const what=e.issue==='json'&&!e.detail?'Ungültiges JSON.':messages[e.issue];
      e.message=e.path+' · '+what+(e.detail&&e.issue!=='bytes'?' '+e.detail:'')
    }
    throw e
  }
}
