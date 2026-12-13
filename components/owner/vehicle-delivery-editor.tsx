"use client";

import { useEffect, useState } from "react";
import { createClient } from "@/lib/supabase/client";

const cleanAreas = [["tagbilaran_city","Tagbilaran City"],["panglao","Panglao"],["dauis","Dauis"],["tagbilaran_airport","Tagbilaran Airport"],["panglao_airport","Panglao Airport"],["tagbilaran_port","Tagbilaran Port"],["tubigon_port","Tubigon Port"],["loboc","Loboc"],["carmen","Carmen"],["baclayon","Baclayon"],["corella","Corella"]] as const;
type Mode = "none" | "free" | "fee";

export function VehicleDeliveryEditor({ carId, hasMany }: { carId: string; hasMany: boolean }) {
  const [mode,setMode]=useState<Mode>("none"); const [selected,setSelected]=useState<Record<string,string>>({});
  const [busy,setBusy]=useState(false); const [message,setMessage]=useState(""); const [confirm,setConfirm]=useState(false);
  useEffect(()=>{let alive=true; void (async()=>{const db=createClient();const [{data:s},{data:a}]=await Promise.all([db.from("vehicle_delivery_settings").select("mode").eq("car_id",carId).maybeSingle(),db.from("vehicle_delivery_areas").select("area_key,fee").eq("car_id",carId)]);if(!alive)return; if(s?.mode)setMode(s.mode as Mode);if(a)setSelected(Object.fromEntries(a.map(item=>[item.area_key,String(item.fee)])));})();return()=>{alive=false}},[carId]);
  const keys=Object.keys(selected);
  async function save(){if(mode!=="none"&&!keys.length){setMessage("Choose at least one delivery area.");return}setBusy(true);setMessage("");const db=createClient();const {error}=await db.rpc("owner_save_vehicle_delivery",{p_car_id:carId,p_mode:mode,p_areas:mode==="none"?[]:keys.map(area_key=>({area_key,fee:mode==="free"?0:Number(selected[area_key]||0)}))});setBusy(false);setMessage(error?"Could not save delivery settings.":"Delivery settings saved.")}
  async function apply(){setBusy(true);setConfirm(false);const {data,error}=await createClient().rpc("owner_apply_delivery_to_all",{p_source_car_id:carId});setBusy(false);setMessage(error?"Could not apply settings.":`Applied to ${data ?? 0} other vehicles.`)}
  return <section className="mt-5 space-y-3 rounded-xl border border-[#dce5f1] p-4"><h3 className="font-semibold">Delivery</h3><div className="grid gap-2 sm:grid-cols-3">{(["none","free","fee"] as const).map(value=><button type="button" key={value} aria-pressed={mode===value} onClick={()=>setMode(value)} className={`min-h-12 rounded-lg border px-3 text-sm font-semibold ${mode===value?"border-[#2457d6] bg-[#eef4ff]":"border-[#dce5f1]"}`}>{value==="none"?"Pickup only":value==="free"?"Free delivery":"Delivery with fee"}</button>)}</div>
    {mode!=="none"&&<div className="flex flex-wrap gap-2">{cleanAreas.map(([key,name])=><label key={key} className="flex min-h-11 items-center gap-2 rounded-full border px-3 text-sm"><input type="checkbox" checked={key in selected} onChange={e=>setSelected(current=>{const next={...current};if(e.target.checked)next[key]="0";else delete next[key];return next})}/>{name}{mode==="fee"&&key in selected&&<input aria-label={`${name} delivery fee`} type="number" inputMode="numeric" min="0" max="5000" step="1" value={selected[key]} onChange={e=>setSelected(current=>({...current,[key]:e.target.value}))} className="w-20 rounded border px-2 py-1"/>}</label>)}</div>}
    <p className="text-xs text-[#5b6f89]">Delivery is arranged between you and the customer. Kuyog Bohol does not collect delivery fees or charge commission on them.</p>
    {mode!=="none"&&!keys.length&&<p role="alert" className="text-sm text-amber-800">Choose at least one area to offer delivery.</p>}
    <div className="flex flex-wrap gap-2"><button type="button" disabled={busy} onClick={save} className="min-h-11 rounded-lg bg-[#2457d6] px-4 text-sm font-semibold text-white disabled:opacity-50">{busy?"Saving…":"Save delivery"}</button>{hasMany&&<button type="button" disabled={busy} onClick={()=>setConfirm(true)} className="min-h-11 rounded-lg border px-4 text-sm font-semibold">Apply to all my vehicles</button>}</div>
    {confirm&&<div role="dialog" aria-modal="true" className="rounded-lg border bg-[#f7faff] p-3 text-sm"><p>This replaces delivery settings on every other non-archived vehicle. Continue?</p><div className="mt-3 flex gap-2"><button type="button" onClick={()=>setConfirm(false)} className="min-h-11 rounded border px-3">Cancel</button><button type="button" onClick={apply} className="min-h-11 rounded bg-[#2457d6] px-3 font-semibold text-white">Confirm</button></div></div>}
    {message&&<p role="status" className="text-sm">{message}</p>}
  </section>;
}
