/* Moments: the photos of ILEAD, seen by everybody who is signed in. */
export const REACTIONS = ["heart", "smile", "star"] as const;
export type Reaction = (typeof REACTIONS)[number];
export const CAPTION_MAX = 80;
export const PHOTOS_PER_DAY = 20;

export interface Photo {
  id: string; at: number; takenAt: number; day: string; caption: string; mine: boolean;
  person: { name: string; committee: string };
  counts: Partial<Record<Reaction, number>>; myReaction: Reaction | null;
}
/*
   GET    /photos?before=<cursor>&mine=1  -> PhotoPage            newest first, 12 a page (own: 60)
   PUT    /photos/:id                     { image, thumb, caption, takenAt }   base64 JPEG; sending it again changes nothing
   DELETE /photos/:id                     the owner, or the OC (care, messages, admin)
   PUT    /photos/:id/reaction            { kind: Reaction | null }
   POST   /photos/seen
   GET    /photos/:id/image | /photos/:id/thumb    image/jpeg
   GET    /oc/albums                      -> { albums: DayAlbum[] }  [care|messages|admin]
   PUT    /oc/albums/:day                 { url: string | null }  [care|messages|admin]
*/
export interface PhotoPage { photos: Photo[]; more: string | null }
/* In the bootstrap: what Today shows. */
export interface PhotoNews { fresh: number; latest: { id: string; caption: string; name: string; committee: string; at: number } | null }
export interface DayAlbum { day: string; url: string }
