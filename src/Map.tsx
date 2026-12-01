import { useEffect, useRef } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import type { Photo } from './model';
interface Props {
  photos: Photo[];
  point: [number, number] | null;
  onPoint: (lat: number, lng: number) => void;
  online: boolean;
  focusLocation: [number, number] | null;
}
export default function PhotoMap({
  photos,
  point,
  onPoint,
  online,
  focusLocation
}: Props) {
  const root = useRef<HTMLDivElement>(null),
    map = useRef<L.Map | null>(null);
  const markers = useRef<L.LayerGroup | null>(null),
    tiles = useRef<L.TileLayer | null>(null);
  const callback = useRef(onPoint);
  callback.current = onPoint;
  useEffect(() => {
    if (!root.current) return;
    const m = L.map(root.current, {
      zoomControl: true,
      preferCanvas: true
    }).setView([0, 0], 2);
    map.current = m;
    markers.current = L.layerGroup().addTo(m);
    m.on('click', (e: L.LeafletMouseEvent) => callback.current(Math.max(-90, Math.min(90, e.latlng.lat)), ((e.latlng.lng + 180) % 360 + 360) % 360 - 180));
    const resize = new ResizeObserver(() => m.invalidateSize());
    resize.observe(root.current);
    return () => {
      resize.disconnect();
      m.remove();
      map.current = null;
    };
  }, []);
  useEffect(() => {
    if (!map.current) return;
    if (online) {
      tiles.current = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
        maxZoom: 19,
        attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
      }).addTo(map.current);
    }
    return () => {
      tiles.current?.remove();
      tiles.current = null;
    };
  }, [online]);
  useEffect(() => {
    const group = markers.current;
    if (!group) return;
    group.clearLayers();
    photos.forEach(p => {
      if (p.latitude == null || p.longitude == null) return;
      const marker = L.circleMarker([p.latitude, p.longitude], {
        radius: 6,
        fillColor: '#366e63',
        fillOpacity: .8,
        color: '#fff',
        weight: 2
      });
      const label = document.createElement('span');
      label.textContent = p.name;
      marker.bindTooltip(label);
      group.addLayer(marker);
    });
    if (point) {
      const icon = L.divIcon({
        className: 'chosen-pin',
        html: '<span></span>',
        iconSize: [28, 36],
        iconAnchor: [14, 36]
      });
      const pin = L.marker(point, {
        icon,
        draggable: true
      }).addTo(group);
      pin.on('dragend', () => {
        const pos = pin.getLatLng();
        callback.current(Math.max(-90, Math.min(90, pos.lat)), ((pos.lng + 180) % 360 + 360) % 360 - 180);
      });
      map.current?.panTo(point);
    } else {
      const locations = photos.filter(p => p.latitude != null && p.longitude != null).map(p => [p.latitude!, p.longitude!] as [number, number]);
      if (locations.length) map.current?.fitBounds(L.latLngBounds(locations), {
        padding: [24, 24],
        maxZoom: 14
      });
    }
  }, [photos, point]);
  // Address and current-location results request a close view once; coordinate edits and map clicks preserve zoom.
  useEffect(() => {
    if (focusLocation) map.current?.setView(focusLocation, 16);
  }, [focusLocation]);
  return <div ref={root} className={`map-canvas ${online ? '' : 'map-offline'}`} aria-label="Location map; click to choose coordinates" />;
}
