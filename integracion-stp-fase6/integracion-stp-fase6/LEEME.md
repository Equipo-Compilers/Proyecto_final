# Integración STP + fase 6 (parches sobre TUS archivos reales)

Copia `src/` sobre la de tu proyecto. Todos los archivos parten de tus versiones
(respetan tus saltos de línea CRLF): solo cambian las líneas indicadas abajo.

## Archivos y qué cambió
| Archivo                                   | Cambio                                                                                       |
|-------------------------------------------|----------------------------------------------------------------------------------------------|
| core/model/network.ts                     | +macAddress?: string en Device (ya no hace falta el cast)                                    |
| core/io/networkJson.ts                    | importar lee y valida vendor, model, stpPriority, macAddress y speedMbps (antes se perdían)  |
| core/algorithms/stp.ts                    | red partida: un Root Bridge por grupo. Campos nuevos: rootSwitchIds, rootBySwitch, partitionCount |
| core/vendors/stpAdapter.ts   (NUEVO)      | costo de puerto por marca/velocidad, MAC efectiva y StpView para la terminal                 |
| core/vendors/validation.ts   (NUEVO/act.) | sanitizeDeviceVendorFields, sanitizeLinkSpeed, normalizeMac                                  |
| core/vendors/terminal.ts                  | CORRECCIÓN: espaciado de "Root ID" y "Bridge ID" en show spanning-tree (ahora igual a IOS)   |
| core/vendors/index.ts                     | exporta validation                                                                           |
| store/networkStore.ts                     | buildStpFromNetwork usa el adaptador; setLinkBandwidth guarda speedMbps; updateDevice recalcula STP al cambiar marca/modelo; quita casts de macAddress |
| ui/panels/DeviceProfilePanel.tsx          | pasa `stp` a la terminal; MAC consistente con el store; avisos de red partida y de datos sin verificar |
| ui/vendor/DevicePanel.tsx, VendorSelector.tsx | PCs/servidores sin pestañas; el cambio de marca manda la prioridad del perfil nuevo       |
| tests/stpVendor.test.ts      (NUEVO)      | 20 pruebas                                                                                   |
| tests/vendorsValidation.test.ts (act.)    | 13 pruebas                                                                                   |

## Comportamiento nuevo
- Con la velocidad del enlace elegida en el panel, el STP calcula el costo según la marca
  de los switches (Cisco = método corto: 1G = 4; TP-Link = método largo de respaldo: 1G = 20000).
- Enlaces SIN velocidad conservan su costo manual; switches SIN marca usan el costo corto de siempre.
  Es decir, una red existente se comporta igual que antes.
- Prim/Kruskal/Dijkstra siguen usando link.cost (no cambian).
- Red partida: cada grupo elige su propio Root Bridge y todos los switches tienen costo finito.
- show spanning-tree y show running-config usan los datos reales de la simulación.

## Después de copiar
1. npm test   (debe pasar; las pruebas nuevas están en src/tests)
2. Si TypeScript marca algo en tus pruebas existentes de stp.ts: StpSimulationResult ahora
   exige rootSwitchIds, rootBySwitch y partitionCount.
3. Si importas una red con prioridad 5000 o MAC inválida, el import ahora la rechaza con
   un mensaje "devices[N]: ..." (antes entraba sin queja).
