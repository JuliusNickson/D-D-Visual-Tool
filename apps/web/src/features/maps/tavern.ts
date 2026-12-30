import { lanternTavern } from '../../../../../shared/lantern-tavern'
import type { MapTemplate } from '../../../../../shared/protocol'

/** Copies of the bundled tavern keep its floor names and decorative timber. */
export const isTavern = ({ mapData }: MapTemplate) => mapData === lanternTavern.mapData
  || JSON.stringify(mapData) === JSON.stringify(lanternTavern.mapData)
