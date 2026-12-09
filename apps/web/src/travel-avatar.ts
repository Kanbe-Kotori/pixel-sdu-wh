import * as THREE from 'three';
import type { Pose } from '../../../packages/contracts/community';
import { carModelScale, type TravelMode, type VehicleMode } from '../../../packages/contracts/movement';
import { createAvatar,pedestrianScale,poseAvatar } from './avatar';
import { createVehicle } from './vehicles';

export function nameplateHeight(travel: TravelMode, pose: Pose) {
  if (travel==='car') return 2.05*carModelScale;
  if (travel!=='walk') return 3;
  return pose==='sitting' ? 1.9 : 2.25;
}

export class TravelAvatar {
  readonly group = new THREE.Group();
  private readonly person: THREE.Group;
  private readonly vehicles = new Map<VehicleMode,ReturnType<typeof createVehicle>>();
  private active: TravelMode = 'walk';

  constructor(remote = false) {
    this.person = createAvatar(remote);
    this.group.add(this.person);
  }

  update(mode: TravelMode, pose: Pose, time: number, distance = 0) {
    if (this.active!==mode) {
      this.active=mode;
      if (mode!=='walk' && !this.vehicles.has(mode)) {
        const vehicle=createVehicle(mode);
        this.vehicles.set(mode,vehicle);
        this.group.add(vehicle.group);
      }
      for (const [kind,vehicle] of this.vehicles) vehicle.group.visible=kind===mode;
    }
    this.person.visible=mode!=='car';
    this.person.scale.setScalar(mode==='walk' ? pedestrianScale : .94);
    const riding=mode==='bicycle' || mode==='scooter';
    this.person.position.set(0,riding ? .65 : 0,riding ? mode==='bicycle' ? .25 : .39 : 0);
    poseAvatar(this.person,mode==='bicycle' || mode==='scooter' ? 'sitting' : pose,time);
    if (mode!=='walk') {
      const radius=mode==='bicycle' ? .5 : mode==='car' ? .37*carModelScale : .38;
      for (const wheel of this.vehicles.get(mode)!.wheels) wheel.rotation.x -= distance/radius;
    }
  }

  dispose() {
    this.group.traverse((object) => {
      if (!(object instanceof THREE.Mesh)) return;
      object.geometry.dispose();
      object.material.dispose();
    });
  }
}
