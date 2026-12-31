import { lanternTavern } from '../../../../../shared/lantern-tavern'
import type { MapData, MapTemplate } from '../../../../../shared/protocol'

const layout = (map: MapData) => JSON.stringify({
  ...map, edges: map.edges.map(e => e.kind === 'door' ? { ...e, state: 'closed' } : e),
})
const original = layout(lanternTavern.mapData)

/** Copies of the bundled tavern keep its floor names and decorative timber, even after a door opens. */
export const isTavern = ({ mapData }: MapTemplate) => mapData === lanternTavern.mapData || layout(mapData) === original
