/* The scanner for a bus leader: the same gate as the OC uses, for one bus only. */
import { ScanBus } from "./scan.tsx";
import "./oc.css";

export default function Leader({ id }: { id: string }) { return <div className="oc leader"><ScanBus id={id} /></div>; }
