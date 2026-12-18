import type { CampusContact, CampusMessage, SharedPlace } from '../../../packages/contracts/community';
import { unpackView } from '../../../packages/contracts/shared-view';
import type { Point } from '../../../packages/contracts/scene';

type Account = {id:string; role:string; displayName:string; verified:boolean};
type Report = {id:string;reason:string;name:string;private:boolean};
const element = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const button = (label: string, run: () => void) => {
  const node = document.createElement('button');
  node.type = 'button';
  node.textContent = label;
  node.addEventListener('click',run);
  return node;
};

async function api<T>(path: string, payload?: object, method?: string): Promise<T> {
  const response = await fetch('/api/community/'+path,{method:method ?? (payload ? 'POST' : 'GET'),
    ...(payload ? {headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)} : {})});
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || '暂时无法完成操作。');
  return result;
}

export class CommunityPanel {
  private user: Account | null = null;
  private mode: 'public' | 'contacts' | 'private' | 'reports' = 'public';
  private peer?: CampusContact;
  private cursor = '0';
  private generation = 0;
  private polling = false;
  private sending = false;
  private moderation = false;
  private canPostPublic = false;
  private contactVersion = '';
  private contacts = new Map<string,CampusContact>();
  private state = element('chat-status');
  private feed = element('chat-messages');
  private text = element<HTMLInputElement>('chat-text');

  constructor(private readonly locate: (point: Point) => void) {
    element('chat-public').addEventListener('click',() => this.show('public'));
    element('chat-contacts').addEventListener('click',() => this.show('contacts'));
    element('chat-moderate').addEventListener('click',() => this.show('reports'));
    element('chat-toggle').addEventListener('click',() => queueMicrotask(() => { void this.poll(); }));
    element('chat-form').addEventListener('submit',(event) => {
      event.preventDefault();
      if (this.sending || !this.user) return;
      this.sending = true;
      const input = this.text.value;
      const generation = this.generation;
      void this.run(async () => {
        try {
          await api('messages',{text:input,peer:this.mode==='private' ? this.peer?.id : undefined});
          if (generation===this.generation && this.text.value===input) this.text.value='';
          if (generation===this.generation) this.state.textContent=this.status();
          await this.poll();
        } finally { this.sending=false; }
      });
    });
    element('chat-search-form').addEventListener('submit',(event) => {
      event.preventDefault();
      void this.run(() => this.search());
    });
    element('chat-clear').addEventListener('click',() => {
      const peer = this.peer;
      if (peer && confirm('清空你这边的聊天记录？')) void this.run(async () => {
        await api('conversations/'+peer.id,undefined,'DELETE');
        if (this.peer?.id===peer.id) this.show('private',peer);
      });
    });
    setInterval(() => { void this.poll(); },1000);
  }

  async shareFriends() {
    if (!this.user) return;
    const {contacts}=await api<{contacts:CampusContact[]}>('contacts');
    return contacts.filter(c=>c.relationship==='friend');
  }

  async sendPlace(peer:string,text:string,place:SharedPlace) {
    await api('messages',{peer,text,place});
    if (this.peer?.id===peer) void this.poll();
  }

  account(user: Account | null, moderation: boolean) {
    const changed = this.user?.id !== user?.id || this.moderation !== moderation;
    this.user = user;
    this.moderation = moderation;
    this.canPostPublic = !!user && (__CAMPUS_BETA__ || user.verified);
    const canReview = !!user && moderation && user.role !== 'registered';
    element('chat-tabs').hidden = !user;
    if (__CAMPUS_BETA__) element('chat-contacts').textContent='好友与地点';
    element('chat-moderate').hidden = !canReview;
    if (changed || !user || (!canReview && this.mode==='reports')) this.show('public');
    else if (this.mode==='public') this.paintComposer();
  }

  private status() {
    if (!this.user) return __CAMPUS_BETA__ ? '登录后可在公频发言，也可添加好友分享地点。' : '登录后可使用公频和私信。';
    if (this.mode==='private') return '与 '+this.peer?.name+(__CAMPUS_BETA__ ? ' 分享的地点' : ' 的私信');
    if (this.mode==='public') return this.canPostPublic ? '校园公频' : '完成校内身份认证后即可在公频发言。';
    return '';
  }

  private paintComposer() {
    element('chat-form').hidden = this.mode==='private' ? __CAMPUS_BETA__ || this.peer?.relationship!=='friend' : !this.canPostPublic;
    this.state.textContent = this.status();
  }

  private show(mode: typeof this.mode, peer?: CampusContact) {
    this.generation++;
    this.mode=mode;
    this.peer=peer;
    this.cursor='0';
    this.contactVersion='';
    this.feed.replaceChildren();
    this.text.value='';
    element('chat-search-results').replaceChildren();
    element('chat-feed').hidden = !this.user || (mode!=='public' && mode!=='private');
    element('chat-private-note').hidden = mode!=='private' || !this.moderation;
    element('chat-clear').hidden = mode!=='private';
    this.text.maxLength = mode==='private' ? 500 : 100;
    element('chat-contacts-panel').hidden = !this.user || mode!=='contacts';
    element('chat-reports').hidden = !this.user || mode!=='reports';
    this.paintComposer();
    for (const id of ['public','contacts','moderate']) element('chat-'+id).setAttribute('aria-pressed',String(
      id===(mode==='private' ? 'contacts' : mode==='reports' ? 'moderate' : mode)));
    void this.poll();
  }

  private async run(action: () => Promise<void>) {
    try { await action(); }
    catch (error) { this.state.textContent = (error as Error).message; }
  }

  private async poll() {
    if (!this.user || element('chat-panel').hidden || document.hidden || this.polling) return;
    const generation = this.generation;
    this.polling=true;
    try {
      if (this.mode==='contacts') {
        const {contacts} = await api<{contacts:CampusContact[]}>('contacts');
        if (generation===this.generation) this.showContacts(contacts);
      } else if (this.mode==='reports') {
        const {reports} = await api<{reports:Report[]}>('moderation');
        if (generation===this.generation) this.showReports(reports);
      } else {
        const params = new URLSearchParams({after:this.cursor});
        if (this.peer) params.set('peer',this.peer.id);
        const {messages,canPostPublic} = await api<{messages:CampusMessage[];canPostPublic?:boolean}>('messages?'+params);
        if (generation===this.generation) {
          if (this.mode==='public' && canPostPublic!==undefined && canPostPublic!==this.canPostPublic) {
            this.canPostPublic=canPostPublic;
            this.paintComposer();
          }
          this.showMessages(messages);
        }
      }
    } catch (error) {
      if (generation===this.generation) {
        if (this.mode==='private') this.feed.replaceChildren();
        this.state.textContent = (error as Error).message;
      }
    } finally {
      this.polling=false;
      if (generation!==this.generation) void this.poll();
    }
  }

  private showMessages(messages: CampusMessage[]) {
    if (!messages.length) return;
    const atBottom=this.feed.scrollHeight-this.feed.scrollTop-this.feed.clientHeight<30;
    for (const message of messages) {
      if (BigInt(message.id)<=BigInt(this.cursor)) continue;
      this.cursor=message.id;
      const line=document.createElement('li');
      const name=document.createElement('strong');
      name.textContent=message.name+' ';
      line.append(name,document.createTextNode(message.text));
      const place=message.place;
      if (place && unpackView(place.view)) {
        const when=document.createElement('small');
        when.textContent=new Date(message.at).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai',hour12:false})+' 发送'
          +(place.meetAt?' · 约在 '+place.meetAt.replace('T',' ')+' 见面':'')+'（北京时间）';
        line.append(when,button('打开地点',()=>{
          location.search=new URLSearchParams({view:place.view}).toString();
        }));
      }
      if (this.moderation && message.senderId!==this.user?.id) line.append(button('举报',() => {
        const reason=prompt('举报原因');
        if (reason?.trim()) void this.run(async () => {
          await api('reports',{id:message.id,reason});
          this.state.textContent='已提交举报。';
        });
      }));
      this.feed.append(line);
    }
    while (this.feed.children.length>250) this.feed.firstElementChild?.remove();
    if (atBottom) this.feed.scrollTop=this.feed.scrollHeight;
  }

  private async search() {
    const generation=this.generation;
    const q=element<HTMLInputElement>('chat-search').value.trim();
    const {people}=await api<{people:{id:string;name:string}[]}>('find?'+new URLSearchParams({q}));
    if (generation!==this.generation) return;
    const results=element('chat-search-results');
    results.replaceChildren(...people.map(({id,name}) => {
      const row=document.createElement('li');
      row.textContent=name+' ';
      if (!this.contacts.has(id)) row.append(button('加好友',() => this.change(id,'request')));
      row.append(button('拉黑',() => { if (confirm('拉黑 '+name+'？')) this.change(id,'block'); }));
      return row;
    }));
    if (!people.length) this.state.textContent='没有找到同学。';
  }

  private change(id: string, action: string) {
    void this.run(async () => {
      await api('contacts/'+id,{action});
      this.state.textContent='已更新。';
      element('chat-search-results').replaceChildren();
      await this.poll();
    });
  }

  private showContacts(contacts: CampusContact[]) {
    this.contacts=new Map(contacts.map((item)=>[item.id,item]));
    const state=JSON.stringify(contacts.map(({position,...contact})=>({...contact,hasPosition:!!position})));
    if (this.contactVersion===state) return;
    this.contactVersion=state;
    const list=element('chat-friends');
    list.replaceChildren(...contacts.map((contact) => {
      const {id,name,relationship,sharing,online,position}=contact;
      const row=document.createElement('li');
      row.textContent=name+' ';
      const add=(label:string, action:string) => row.append(button(label,() => this.change(id,action)));
      if (relationship==='friend') {
        row.append(online ? '在线 ' : '离线 ',button(contact.unreadPlace?'新地点':__CAMPUS_BETA__?'地点':'私信',() => this.show('private',contact)));
        if (!__CAMPUS_BETA__) add(sharing ? '停止共享位置' : '允许共享位置',sharing ? 'unshare' : 'share');
        if (position) row.append(button('看位置',() => {
          const latest=this.contacts.get(id)?.position;
          if (latest) this.locate(latest);
        }));
        row.append(button('移除',() => { if (confirm('移除好友 '+name+'？')) this.change(id,'remove'); }));
      } else if (relationship==='past') row.append(button('查看旧消息',() => this.show('private',contact)));
      else if (relationship==='incoming') { add('同意','accept'); add('拒绝','remove'); }
      else if (relationship==='outgoing') add('撤回申请','remove');
      if (relationship==='blocked') add('解除拉黑','unblock');
      else row.append(button('拉黑',() => { if (confirm('拉黑 '+name+'？')) this.change(id,'block'); }));
      return row;
    }));
    if (!contacts.length) list.textContent='可以按昵称或 ID 找同学。';
  }

  private showReports(reports: Report[]) {
    const version=JSON.stringify(reports);
    if (this.contactVersion===version) return;
    this.contactVersion=version;
    const list=element('chat-reports');
    list.replaceChildren(...reports.map(({id,name,reason,private:isPrivate}) => {
      const row=document.createElement('li');
      row.textContent=`${name} · ${isPrivate ? '私信' : '公频'} · ${reason} `;
      for (const [label,action] of [['查看被举报消息','inspect'],['结案','resolve'],['公频禁言','mute'],['限制互动','ban']]) {
        row.append(button(label,() => {
          const reason=prompt('处理依据');
          if (!reason?.trim()) return;
          const time=action==='mute' || action==='ban' ? prompt('限制多少分钟？','60') : undefined;
          if (time===null) return;
          void this.run(async () => {
            const result=await api<{text?:string}>('moderation/'+id,{action,reason,minutes:time ? Number(time) : undefined});
            this.state.textContent=result.text ?? '已处理举报。';
            await this.poll();
          });
        }));
      }
      return row;
    }));
    if (!reports.length) list.textContent='暂无待处理举报。';
  }
}
