const FN = "https://pznpibrlcbjpcoxagxns.supabase.co/functions/v1/offer-public";
const T = new URLSearchParams(location.search).get("t") || "";
const $ = document.getElementById("c");
const DAYS = ["ראשון","שני","שלישי","רביעי","חמישי","שישי","שבת"];
const esc = s => String(s).replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const hm = ms => new Date(ms).toLocaleTimeString("he-IL", {hour:"2-digit", minute:"2-digit", hour12:false, timeZone:"Asia/Jerusalem"});
const day = ms => { const d = new Date(ms); const z = new Date(d.toLocaleString("en-US",{timeZone:"Asia/Jerusalem"})); return "יום " + DAYS[z.getDay()] + " · " + z.getDate() + "/" + (z.getMonth()+1); };
const show = (big, txt) => { $.innerHTML = '<div class="msg"><span class="big">'+big+'</span>'+txt+'</div>'; };
let sel = null;
async function load(){
  if(!T) return show("🔗","הקישור אינו תקין.");
  let r; try { r = await fetch(FN + "?t=" + encodeURIComponent(T)); } catch(e){ return show("📡","אין חיבור לאינטרנט. נסו שוב."); }
  if(r.status === 404) return show("⌛","ההצעה כבר לא בתוקף.<br>אפשר לפנות אליי ישירות.");
  const o = await r.json();
  if(o.answered) return show("✅","התשובה כבר נשלחה. תודה!");
  if(o.expired) return show("⌛","תוקף ההצעה הסתיים.<br>אפשר לפנות אליי ישירות.");
  let h = '<h1>'+(o.name ? 'שלום '+esc(o.name) : 'שלום')+'</h1><p class="sub">'+(o.title ? esc(o.title)+' · ' : '')+'בחרו את המועד שנוח לכם:</p>';
  (o.slots||[]).forEach(s => { h += '<button class="slot" data-c="'+s.b+'"><b>'+day(s.b)+'</b><span>'+hm(s.b)+'–'+hm(s.e)+'</span></button>'; });
  h += '<button class="slot none" data-c="none"><b>אף מועד לא מתאים</b></button>';
  h += '<textarea id="note" maxlength="300" placeholder="הערה (לא חובה)"></textarea><button class="go" id="go" disabled>שליחה</button>';
  if(o.expiry) h += '<p class="exp">ההצעה בתוקף עד '+day(o.expiry)+' '+hm(o.expiry)+'</p>';
  $.innerHTML = h;
  $.querySelectorAll(".slot").forEach(b => b.onclick = () => {
    $.querySelectorAll(".slot").forEach(x => x.classList.remove("sel")); b.classList.add("sel");
    sel = b.dataset.c; document.getElementById("go").disabled = false;
  });
  document.getElementById("go").onclick = async () => {
    const g = document.getElementById("go"); g.disabled = true; g.textContent = "שולח…";
    try {
      const r = await fetch(FN, {method:"POST", headers:{"Content-Type":"application/json"}, body: JSON.stringify({t:T, choice:sel, note:document.getElementById("note").value})});
      if(r.ok) return show("✅", sel === "none" ? "התשובה נשלחה. תודה, אחזור אליכם." : "המועד נבחר, תודה!<br>תקבלו אישור סופי בקרוב.");
      if(r.status === 409) return show("✅","התשובה כבר נשלחה. תודה!");
      if(r.status === 410) return show("⌛","תוקף ההצעה הסתיים.");
      throw 0;
    } catch(e){ g.disabled = false; g.textContent = "שליחה"; alert("השליחה נכשלה, נסו שוב."); }
  };
}
load();
