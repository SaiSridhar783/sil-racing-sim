# Licences of the circuit data

The second circuit is the Grand Prix layout of Brands Hatch, made from open data by `scripts/circuit.py`. Its table,
`crates/track/src/brands_hatch.rs`, has its own licence, whatever the licence of the code around it: the
[Open Database License 1.0](https://opendatacommons.org/licenses/odbl/1-0/). You may use, share and change it if you name the sources
below and pass on what you make from it under the same licence.

| part of the table | source | licence | what the source asks for |
|---|---|---|---|
| course of the road: curvature, first heading, spacing, start line | [OpenStreetMap](https://www.openstreetmap.org), the ways tagged `highway=raceway`, as of 25 December 2026, 07:13 UTC | [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/) | '© OpenStreetMap contributors', the name of the licence, a link to [openstreetmap.org/copyright](https://www.openstreetmap.org/copyright), and the table itself offered to everybody who gets something made from it |
| heights, banking | [LIDAR Composite Digital Terrain Model 1 m](https://environment.data.gov.uk/dataset/13787b9a-26a4-4775-8523-806d13af58fc), Environment Agency | [Open Government Licence v3.0](https://www.nationalarchives.gov.uk/doc/open-government-licence/version/3/) | '© Environment Agency copyright and/or database right 2022. All rights reserved.' and a link to the licence |
| widths, gravel beds | [National LIDAR Programme, Intensity 1 m](https://environment.data.gov.uk/dataset/2e8d0733-4f43-48b4-9e51-631c25d1b0a9), Environment Agency, flown from 29 January to 7 February 2018 | Open Government Licence v3.0 | the same |

Where the circuit is shown:

> © OpenStreetMap contributors (ODbL), © Environment Agency copyright and/or database right 2022 (OGL v3)

Kerbs are an assumption of this project; no source is behind them. Gravel is what lies outside a bend and reflects the laser more than asphalt and less than grass.

The outline in the [racetrack database of TUM](https://github.com/TUMFTM/racetrack-database) is under the LGPL-3.0, which cannot be
mixed with the ODbL. The script downloads it to compare lengths and widths with it. No number of it is in the table or in this
repository.

This project is not connected with the circuit, its owner, or any of the sources.
