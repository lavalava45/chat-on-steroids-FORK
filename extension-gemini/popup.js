const status = document.getElementById('state');
const pair = document.getElementById('pair');
const disconnect = document.getElementById('disconnect');
async function refresh() { try { const result = await chrome.runtime.sendMessage({type:'status'}); status.textContent = result.paired && result.port ? `Connected · port ${result.port}` : result.port ? 'COS found · connect this addon' : 'Compatible COS not found'; } catch {status.textContent='Bridge unavailable';} }
pair.onclick = async () => {pair.disabled=true; status.textContent='Approve pairing in COS…'; try {const r=await chrome.runtime.sendMessage({type:'pair'}); if(!r.ok){status.textContent=r.error || 'Pairing failed';return;}await refresh();} finally {pair.disabled=false;}};
disconnect.onclick = async () => {await chrome.runtime.sendMessage({type:'disconnect'}); await refresh();};
void refresh();
