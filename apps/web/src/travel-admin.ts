import {maxTravelPoints, travelKey, type Building, type Landmark, type Point, type TravelConfig, type TravelTarget} from '../../../packages/contracts/scene';

export async function fetchTravel(): Promise<TravelConfig> {
  const response = await fetch('/api/travel');
  if (!response.ok) throw new Error('无法读取地点配置。');
  return response.json();
}

type Pick = 'target' | 'arrival';

export class TravelAdmin {
  private current: TravelConfig;
  private draft: TravelConfig['points'];
  private editing: number | null = null;
  private picking: Pick | null = null;
  private readonly rows = document.createElement('div');
  private readonly status = document.createElement('p');
  private readonly cancel = this.button('取消地图选择', () => this.cancelPick());
  private pending = false;

  constructor(private readonly root: HTMLElement, config: TravelConfig, private readonly buildings: Map<string, Building>,
              private readonly landmarks: Map<string,Landmark>,
              private readonly walkable: (point: Point) => boolean, private readonly saved: (config: TravelConfig) => void,
              private readonly marker: (point: Point | null, center?: boolean) => void,
              private readonly focus: (point: Point) => void, private readonly changed: () => void) {
    this.current = config;
    this.draft = structuredClone(config.points);
    this.status.setAttribute('role','status');
    this.rows.className = 'travel-list';
    this.cancel.hidden = true;
    const actions = document.createElement('div');
    actions.className = 'travel-actions';
    actions.append(this.button('在地图上添加地点', () => {
      if (this.draft.length >= maxTravelPoints) return this.message(`最多可设置 ${maxTravelPoints} 个地点。`);
      this.editing = null;
      this.marker(null);
      this.beginPick('target');
      this.render();
    }), this.button('保存配置', () => void this.save()), this.button('重新载入', () => void this.reload()));
    root.replaceChildren(actions,this.status,this.cancel,this.rows);
    this.render();
  }

  pickBuilding(building: Building) {
    if (this.picking !== 'target') return false;
    if (!this.buildings.has(building.id)) {
      this.message('请选择校内建筑。');
      return true;
    }
    return this.pickTarget({buildingId:building.id},building.center);
  }

  pickLandmark(place: Landmark) {
    if (this.picking !== 'target') return false;
    if (!this.landmarks.has(place.id) || !place.point) {
      this.message('请选择已定位的地标。');
      return true;
    }
    return this.pickTarget({landmarkId:place.id},place.point);
  }

  private pickTarget(target: TravelTarget, center: Point) {
    const key = travelKey(target);
    if (this.draft.some((point,index) => travelKey(point) === key && index !== this.editing)) {
      this.message('这里已经设置过传送点。');
      return true;
    }
    const choice = {...target,arrival:[NaN,NaN] as Point};
    if (this.editing === null) {
      this.editing = this.draft.length;
      this.draft.push(choice);
    } else {
      const existing = this.draft[this.editing];
      if (travelKey(existing) === key) {
        this.cancelPick();
        return true;
      }
      this.draft[this.editing] = choice;
    }
    this.marker(null);
    this.focus(center);
    this.beginPick('arrival');
    this.render();
    return true;
  }

  pickGround(point: Point) {
    if (this.picking !== 'arrival' || this.editing === null) return false;
    const rounded = point.map((value) => Math.round(value * 100) / 100) as Point;
    if (!this.walkable(rounded)) {
      this.message('请点击校内可步行的位置，例如建筑入口外的道路。');
      return true;
    }
    this.draft[this.editing].arrival = rounded;
    this.endPick();
    this.marker(rounded);
    this.message('落点已选，可微调坐标，再保存配置。');
    this.render();
    return true;
  }

  cancelPick() {
    if (this.picking) this.message('');
    this.endPick();
  }

  close() {
    this.cancelPick();
    this.marker(null);
  }

  private beginPick(kind: Pick) {
    this.picking = kind;
    this.root.dataset.pick = kind;
    this.cancel.hidden = false;
    this.message(kind === 'target' ? '点地图上的建筑，或点蓝色的地标名称。' : '点选传送后要到达的位置。');
    this.changed();
  }

  private endPick() {
    if (!this.picking) return;
    this.picking = null;
    delete this.root.dataset.pick;
    this.cancel.hidden = true;
    this.changed();
  }

  private message(text: string) {
    this.status.textContent = text;
  }

  private button(text: string, action: () => void) {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = text;
    button.addEventListener('click', () => { if (!this.pending) action(); });
    return button;
  }

  private render() {
    this.rows.replaceChildren(...this.draft.map((point,index) => {
      const group = document.createElement('fieldset');
      const name = point.buildingId !== undefined
        ? this.buildings.get(point.buildingId)?.name || '未命名建筑' : this.landmarks.get(point.landmarkId)?.name || '地标';
      const heading = this.button(name, () => {
        this.cancelPick();
        this.editing = this.editing === index ? null : index;
        this.marker(this.editing === null ? null : this.validPoint(point.arrival),true);
        this.render();
      });
      heading.className = 'travel-place-heading';
      heading.setAttribute('aria-expanded',String(this.editing === index));
      group.append(heading);
      if (this.editing !== index) return group;

      const coords = document.createElement('div');
      coords.className = 'form-columns';
      for (const [axis,title] of ['向东（米）','向北（米）'].entries()) {
        const label = document.createElement('label');
        label.textContent = title;
        const input = document.createElement('input');
        input.type = 'number';
        input.step = 'any';
        input.value = Number.isFinite(point.arrival[axis]) ? String(point.arrival[axis]) : '';
        input.addEventListener('input', () => {
          if (this.picking === 'arrival') this.cancelPick();
          point.arrival[axis] = input.valueAsNumber;
          this.marker(this.validPoint(point.arrival));
        });
        label.append(input);
        coords.append(label);
      }
      const actions = document.createElement('div');
      actions.className = 'travel-actions';
      actions.append(this.button('在地图上重选地点', () => this.beginPick('target')),
        this.button('在地图上选落点', () => this.beginPick('arrival')));
      const order = document.createElement('div');
      order.className = 'travel-actions';
      const move = (direction: number) => {
        this.cancelPick();
        const neighbor = index + direction;
        [this.draft[index],this.draft[neighbor]] = [this.draft[neighbor],this.draft[index]];
        this.editing = neighbor;
        this.render();
      };
      const up = this.button('上移', () => move(-1));
      const down = this.button('下移', () => move(1));
      up.disabled = index === 0;
      down.disabled = index === this.draft.length - 1;
      order.append(up,down,this.button('移除', () => {
        this.close();
        this.draft.splice(index,1);
        this.editing = null;
        this.render();
      }));
      group.append(coords,actions,order);
      return group;
    }));
  }

  private validPoint(point: Point) {
    return point.every(Number.isFinite) && this.walkable(point) ? point : null;
  }

  private async update(load: () => Promise<TravelConfig>, message: string) {
    this.pending = true;
    this.cancelPick();
    this.rows.inert = true;
    try {
      this.current = await load();
      this.draft = structuredClone(this.current.points);
      this.saved(this.current);
      if (this.editing !== null && !this.draft[this.editing]) this.editing = null;
      const point = this.editing === null ? null : this.draft[this.editing].arrival;
      if (!this.root.hidden) this.marker(point);
      this.render();
      this.message(message);
    } catch (error) {
      this.message(error instanceof Error ? error.message : '无法更新地点配置。');
    } finally {
      this.pending = false;
      this.rows.inert = false;
    }
  }

  private save() {
    const invalid = this.draft.findIndex(({arrival}) => !this.validPoint(arrival));
    if (invalid >= 0) {
      this.editing = invalid;
      this.message('传送落点须在校内可步行区域。请检查坐标或在地图上重选。');
      this.render();
      return;
    }
    return this.update(async () => {
      const response = await fetch('/api/admin/travel',{
        method:'PUT',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({revision:this.current.revision,points:this.draft}),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error ?? '保存失败。');
      return result;
    },'已保存地点及传送落点。');
  }

  private reload() {
    return this.update(fetchTravel,'已载入服务器配置。');
  }
}
