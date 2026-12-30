const offlineDrafts = (() => {
  const kinds = Object.freeze({
    product: 'Изделие', batch: 'Партия', supply: 'Поставка', task: 'Задача',
    message: 'Сообщение', note: 'Заметка'
  });
  let running;
  const fields = ({id,kind,title,body,deleted}) => ({id,kind,title,body,deleted});
  const ownerId = () => getCurrentUser()?.authUserId;
  const read = async owner => (await dbGet('offline-drafts:' + owner)) || {};
  const cloudRow = remote => ({...fields(remote), version:remote.version, pending:[]});
  const clean = value => String(value??'').trim();

  function applyEdit(row, values, operation) {
    const pending = row?.pending || [];
    return {...row,...values,version:row?.version || 0,
      pending:[...pending,{...values,operation,expected:(row?.version || 0)+pending.length}]};
  }

  async function save(owner, values, original) {
    const draft = { id:values.id || crypto.randomUUID(), kind:values.kind,
      title:clean(values.title), body:clean(values.body), deleted:!!values.deleted };
    if (!Object.hasOwn(kinds,draft.kind) || (!draft.deleted&&!draft.title) ||
        [...draft.title].length>160 || [...draft.body].length>12000)
      throw Error('Укажите название до 160 символов и текст до 12 000 символов.');
    await updateDraftStore(owner, state => {
      const current = state[draft.id];
      if (current?.conflict) throw Error('Сначала выберите версию черновика.');
      if (original && current && (current.version!==original.version ||
          current.pending.at(-1)?.operation!==original.pending.at(-1)?.operation)) {
        throw Error('Черновик уже изменился. Откройте свежую версию.');
      }
      if (draft.deleted) { draft.title=''; draft.body=''; }
      if (current && Object.keys(draft).every(key=>current[key]===draft[key])) return;
      state[draft.id]=applyEdit(current,draft,crypto.randomUUID());
    });
    void sync();
  }

  async function resolve(owner,id,keepLocal) {
    await updateDraftStore(owner,state=>{
      const row=state[id];
      if (!row?.conflict) return;
      const remote=row.conflict.current;
      if (keepLocal) state[id]=applyEdit({version:remote?.version||0},fields(row),crypto.randomUUID());
      else if (remote) state[id]=cloudRow(remote);
      else delete state[id];
    });
    void sync();
  }

  async function synchronize(owner) {
    const sb=await initCloud();
    if (!sb || owner!==ownerId()) return false;
    const {data:sessionData,error:sessionError}=await sb.auth.getSession();
    const session=sessionData?.session;
    if (sessionError || session?.user?.id!==owner || !session.access_token) return false;
    const request=async (op,args={})=>{
      if (owner!==ownerId() || navigator.onLine===false) throw Error('Нет подключения');
      const {data:result,error}=await sb.rpc('rusich_offline_drafts',{op,args:{...args,owner}})
        .setHeader('Authorization','Bearer '+session.access_token)
        .abortSignal(AbortSignal.timeout(8000));
      if(error) throw Error(error.message);
      return result;
    };
    const state=await read(owner);
    for (const [id,row] of Object.entries(state)) {
      if (row.conflict) continue;
      for (const mutation of row.pending) {
        const result=await request('apply',mutation);
        if (!result?.conflict && result?.version!==mutation.expected+1) throw Error('Черновик не подтверждён');
        const stop=await updateDraftStore(owner,current=>{
          const item=current[id];
          if (item?.pending[0]?.operation!==mutation.operation) return true;
          if (result.conflict) {
            item.conflict={current:result.current};
            return true;
          }
          item.version=result.version;
          item.pending.shift();
          return false;
        });
        if (stop) break;
      }
    }
    const remote=await request('list');
    if (!Array.isArray(remote)) throw Error('Список черновиков недоступен');
    await updateDraftStore(owner,current=>{
      for (const row of remote) {
        const here=current[row.id];
        if (!here?.pending.length && (!here || here.version<=row.version)) current[row.id]=cloudRow(row);
        else if (here.conflict && (here.conflict.current?.version||0)<row.version) here.conflict.current=row;
      }
    });
    return true;
  }

  function sync() {
    if (running) return running;
    const owner=ownerId();
    if (!owner || navigator.onLine===false) return Promise.resolve(false);
    running=synchronize(owner).catch(()=>false).finally(()=>{
      running=null;
      window.dispatchEvent(new Event('rusich-drafts-updated'));
    });
    return running;
  }

  return { kinds, read, save, resolve, sync };
})();
