-- Visit and campaign analytics. Privacy by design: no IP address, no user agent and no cookie id is ever stored.
-- track_daily holds counters only. track_visitors holds a one-way hash that changes every day (salted), so a person cannot be followed across days.

CREATE TABLE IF NOT EXISTS track_daily (
  day          date     NOT NULL,
  hour         smallint NOT NULL CHECK (hour BETWEEN 0 AND 23),
  kind         text     NOT NULL CHECK (kind IN ('view', 'click', 'order')),
  path         text     NOT NULL DEFAULT '',
  link         text     NOT NULL DEFAULT '',
  country      text     NOT NULL DEFAULT '',
  grp          text     NOT NULL CHECK (grp IN ('vn', 'other')),
  ref_host     text     NOT NULL DEFAULT '',
  utm_source   text     NOT NULL DEFAULT '',
  utm_medium   text     NOT NULL DEFAULT '',
  utm_campaign text     NOT NULL DEFAULT '',
  utm_content  text     NOT NULL DEFAULT '',
  n            integer  NOT NULL DEFAULT 0,
  PRIMARY KEY (day, hour, kind, path, link, country, grp, ref_host, utm_source, utm_medium, utm_campaign, utm_content)
);
CREATE INDEX IF NOT EXISTS track_daily_day_idx ON track_daily (day);

CREATE TABLE IF NOT EXISTS track_visitors (
  day          date NOT NULL,
  vid          text NOT NULL,
  grp          text NOT NULL CHECK (grp IN ('vn', 'other')),
  utm_source   text NOT NULL DEFAULT '',
  utm_campaign text NOT NULL DEFAULT '',
  PRIMARY KEY (day, vid)
);

-- Registry of tagged links the OC has published, so that every UTM seen in traffic can be audited against the real post.
CREATE TABLE IF NOT EXISTS utm_links (
  id           bigserial PRIMARY KEY,
  name         text NOT NULL,
  base_url     text NOT NULL,
  utm_source   text NOT NULL,
  utm_medium   text NOT NULL DEFAULT '',
  utm_campaign text NOT NULL,
  utm_content  text NOT NULL DEFAULT '',
  drive_url    text NOT NULL DEFAULT '',
  image_url    text NOT NULL DEFAULT '',
  note         text NOT NULL DEFAULT '',
  archived     boolean NOT NULL DEFAULT false,
  created_by   text NOT NULL DEFAULT '',
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (utm_source, utm_medium, utm_campaign, utm_content)
);
