// Snapshot sintetis khusus pengujian pencarian; tidak dimuat aplikasi/seed produksi.
import { mapFixture } from "./map-fixture.mjs";
export function deviceSearchFixture() {
  const data = mapFixture();
  data.odps[0].name = "ODP-NAMA-SAMA";
  data.odps.push({ ...data.odps[0], id: 99, odc_id: 3, location: "Tiang demo OLT kedua", coordinate_mode: "none" });
  data.odcs.push({ ...data.odcs[0], id: 99, olt_id: 2, location: "Kabinet demo belum tersambung", coordinate_mode: "none" });
  data.interfaceMappings.push({ id: 99, odc_id: 3, core: 1, port_id: 21 });
  data.links.push({ id: 99, odc_id: 3, odc_core: 1, odp_id: 99, odp_core: 1 });
  data.cores = [{ id: 1, source: "odc_to_odp", odp_id: 2, core: 7, status: "used", destination: "Pelanggan demo" }];
  for (const odc of data.odcs) odc.olt_name = data.olts.find(olt => olt.id === odc.olt_id)?.name;
  for (const odp of data.odps) odp.odc_name = data.odcs.find(odc => odc.id === odp.odc_id)?.name;
  for (const link of data.links) {
    link.odc_name = data.odcs.find(odc => odc.id === link.odc_id)?.name;
    link.odp_name = data.odps.find(odp => odp.id === link.odp_id)?.name;
  }
  return data;
}
