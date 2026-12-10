// Auto-generated from SKU_with_Units_per_Box.xlsx in src/app/dashboard/Box_Qty/
// Defines units per box / carton for each SKU.
// Regenerate via: node generate-box-mapping.js

import { lookupMmd } from "./mmd-mapping";

export interface BoxQtyEntry {
  code: string;
  name: string;
  unitsPerBox: number;
}

export const BOX_QTY_BY_CODE: Record<string, BoxQtyEntry> = {
  "FYS0001": {
    "code": "FYS0001",
    "name": "YOGHURT STRAWBERRY 100GM",
    "unitsPerBox": 36
  },
  "PCD0010": {
    "code": "PCD0010",
    "name": "POUCH CURD 400GM",
    "unitsPerBox": 25
  },
  "SCD0006": {
    "code": "SCD0006",
    "name": "SET CURD 1KG (BUCKET)",
    "unitsPerBox": 8
  },
  "SCD0005": {
    "code": "SCD0005",
    "name": "SET CURD 400GM",
    "unitsPerBox": 12
  },
  "GRY0001": {
    "code": "GRY0001",
    "name": "GREEK YOGHURT 100GM",
    "unitsPerBox": 36
  },
  "SHM0002": {
    "code": "SHM0002",
    "name": "SHRIKHAND MANGO 100GM",
    "unitsPerBox": 24
  },
  "CCM0003": {
    "code": "CCM0003",
    "name": "CREAM CHEESE 200GM",
    "unitsPerBox": 24
  },
  "PAN0003": {
    "code": "PAN0003",
    "name": "PANEER 200GM",
    "unitsPerBox": 50
  },
  "CSE0004": {
    "code": "CSE0004",
    "name": "CHEESE SLICE 100GM",
    "unitsPerBox": 120
  },
  "SCD0013": {
    "code": "SCD0013",
    "name": "PROBOTIC CURD 400GM",
    "unitsPerBox": 12
  },
  "FYB0001": {
    "code": "FYB0001",
    "name": "YOGHURT BLUEBERRY 100GM",
    "unitsPerBox": 36
  },
  "CSE0001": {
    "code": "CSE0001",
    "name": "CHEESE SLICE 200GM",
    "unitsPerBox": 60
  },
  "PANTF01": {
    "code": "PANTF01",
    "name": "TOFU PANEER 200GM",
    "unitsPerBox": 40
  },
  "PCD0001": {
    "code": "PCD0001",
    "name": "POUCH CURD 200GM",
    "unitsPerBox": 50
  },
  "FYM0001": {
    "code": "FYM0001",
    "name": "YOGHURT MANGO 100GM",
    "unitsPerBox": 36
  },
  "CSN0001": {
    "code": "CSN0001",
    "name": "CHEESE SPREAD NATURAL 200GM",
    "unitsPerBox": 24
  },
  "PAN0032": {
    "code": "PAN0032",
    "name": "HIGH PROTEIN PANEER 200GM",
    "unitsPerBox": 50
  },
  "SKYR0007": {
    "code": "SKYR0007",
    "name": "SKYR 700GM",
    "unitsPerBox": 12
  },
  "GRY0008": {
    "code": "GRY0008",
    "name": "GREEK YOGHURT BLUEBERRY 100GM",
    "unitsPerBox": 36
  },
  "SKYR0009": {
    "code": "SKYR0009",
    "name": "SKYR BLUEBERRY - 225 GM",
    "unitsPerBox": 24
  },
  "GRY0010": {
    "code": "GRY0010",
    "name": "GREEK YOGHURT BLUEBERRY 225GM",
    "unitsPerBox": 24
  },
  "SCD0012": {
    "code": "SCD0012",
    "name": "PROBOTIC CURD 200GM",
    "unitsPerBox": 24
  },
  "PAR0001": {
    "code": "PAR0001",
    "name": "MALABAR PAROTA",
    "unitsPerBox": 20
  },
  "BAT0001": {
    "code": "BAT0001",
    "name": "BATTER 1KG",
    "unitsPerBox": 12
  },
  "KHO0001": {
    "code": "KHO0001",
    "name": "KHOVA 200GM",
    "unitsPerBox": 20
  },
  "GRY0009": {
    "code": "GRY0009",
    "name": "GREEK YOGHURT - 700gm",
    "unitsPerBox": 12
  },
  "PAN0040": {
    "code": "PAN0040",
    "name": "HIGH PROTEIN PANEER 500GM",
    "unitsPerBox": 24
  },
  "TAB0007": {
    "code": "TAB0007",
    "name": "BUTTER CHIPLET SP (10*10g=100g)",
    "unitsPerBox": 48
  },
  "SCD0019": {
    "code": "SCD0019",
    "name": "PRO BIOTIC CURD 1 KG",
    "unitsPerBox": 8
  },
  "CRE0010": {
    "code": "CRE0010",
    "name": "UHT CREAM 250ML",
    "unitsPerBox": 32
  },
  "MID0002": {
    "code": "MID0002",
    "name": "MISHTI DOI 100GM",
    "unitsPerBox": 36
  },
  "CCS0002": {
    "code": "CCS0002",
    "name": "CHEESE CUBES 200GM",
    "unitsPerBox": 60
  },
  "SHE0002": {
    "code": "SHE0002",
    "name": "SHRIKHAND ELLACHI 100GM",
    "unitsPerBox": 24
  },
  "SKYR0001": {
    "code": "SKYR0001",
    "name": "SKYR 100GM",
    "unitsPerBox": 36
  },
  "PAN0002": {
    "code": "PAN0002",
    "name": "PANEER 500GM",
    "unitsPerBox": 24
  },
  "FYP0001": {
    "code": "FYP0001",
    "name": "YOGHURT PEACH 100GM",
    "unitsPerBox": 36
  },
  "SCD0004": {
    "code": "SCD0004",
    "name": "SET CURD 200GM",
    "unitsPerBox": 24
  },
  "GRY0006": {
    "code": "GRY0006",
    "name": "GREEK YOGHURT 225GM",
    "unitsPerBox": 24
  },
  "SKYR0005": {
    "code": "SKYR0005",
    "name": "SKYR 225GM",
    "unitsPerBox": 24
  },
  "MKP0013": {
    "code": "MKP0013",
    "name": "UHT DOUBLE TONED MILK-1 LTR (MMD)",
    "unitsPerBox": 12
  },
  "SCM0001": {
    "code": "SCM0001",
    "name": "SCM 200GM",
    "unitsPerBox": 48
  },
  "MKP0018": {
    "code": "MKP0018",
    "name": "LACTOSE FREE TONED MILK 250ML",
    "unitsPerBox": 32
  },
  "MKP0014": {
    "code": "MKP0014",
    "name": "UHT TONED MILK - 1LTR (MMD)",
    "unitsPerBox": 12
  },
  "PAN0001": {
    "code": "PAN0001",
    "name": "PANEER 1KG",
    "unitsPerBox": 12
  },
  "TAB0001": {
    "code": "TAB0001",
    "name": "TABLE BUTTER 100GM",
    "unitsPerBox": 150
  },
  "SKYR0008": {
    "code": "SKYR0008",
    "name": "SKYR BLUEBERRY - 100 GM",
    "unitsPerBox": 36
  },
  "MOZ0025": {
    "code": "MOZ0025",
    "name": "MOZZARELLA DICED 200GM",
    "unitsPerBox": 54
  },
  "BAT0004": {
    "code": "BAT0004",
    "name": "RED RICE BATTER-1 KG",
    "unitsPerBox": 20
  },
  "COB0003": {
    "code": "COB0003",
    "name": "COOKING BUTTER 500GM",
    "unitsPerBox": 30
  },
  "COB0001": {
    "code": "COB0001",
    "name": "COOKING BUTTER 100GM",
    "unitsPerBox": 150
  },
  "CSB0002": {
    "code": "CSB0002",
    "name": "CHEESE BLOCK 200GM",
    "unitsPerBox": 60
  },
  "ICPBCO003": {
    "code": "ICPBCO003",
    "name": "BADAM PISTA 120 ML",
    "unitsPerBox": 20
  },
  "ICBACO001": {
    "code": "ICBACO001",
    "name": "BANANA CARAMEL 90 ML",
    "unitsPerBox": 20
  },
  "ICCHCO005": {
    "code": "ICCHCO005",
    "name": "CHOCOLATE 120 ML",
    "unitsPerBox": 20
  },
  "ICCHSW003": {
    "code": "ICCHSW003",
    "name": "RND. SANDWICH - CHOCOLATE 80ML",
    "unitsPerBox": 24
  },
  "ICMAFT001": {
    "code": "ICMAFT001",
    "name": "MANGO 500ML TUB",
    "unitsPerBox": 30
  },
  "ICCAST001": {
    "code": "ICCAST001",
    "name": "CHOCO BAR - ALMOND 60ML",
    "unitsPerBox": 24
  },
  "GRY0004": {
    "code": "GRY0004",
    "name": "GREEK YOGHURT -CEREALS 100GM",
    "unitsPerBox": 36
  },
  "CHE0012": {
    "code": "CHE0012",
    "name": "HIGH PROTEIN CHEDDAR CHEESE 200GM",
    "unitsPerBox": 50
  },
  "MOZ0024": {
    "code": "MOZ0024",
    "name": "MOZZARELLA SHREDDED 200GM",
    "unitsPerBox": 54
  },
  "GRY0005": {
    "code": "GRY0005",
    "name": "GREEK YOGHURT -HONEY AND FIG 100GM",
    "unitsPerBox": 36
  },
  "TAB0023": {
    "code": "TAB0023",
    "name": "TABLE BUTTER TUB 200GM",
    "unitsPerBox": 24
  },
  "MOZ0005": {
    "code": "MOZ0005",
    "name": "MOZZARELLA SHREDDED 500GM",
    "unitsPerBox": 20
  },
  "ICDUST002": {
    "code": "ICDUST002",
    "name": "DUET CAPELLA BAR - 80ML(CHOCOLATE AND VANILLA)",
    "unitsPerBox": 20
  },
  "ICLIFT001": {
    "code": "ICLIFT001",
    "name": "DULCE DE LECHE 500ML TUB",
    "unitsPerBox": 30
  },
  "SCM0003": {
    "code": "SCM0003",
    "name": "SCM 395GM",
    "unitsPerBox": 36
  },
  "MOZ0001": {
    "code": "MOZ0001",
    "name": "MOZZARELLA CHEESE 200GM",
    "unitsPerBox": 60
  },
  "PAN0008": {
    "code": "PAN0008",
    "name": "PANEER CUBES FROZEN 200GM",
    "unitsPerBox": 54
  },
  "DWR0003": {
    "code": "DWR0003",
    "name": "DAIRY WHITNER 500 GM",
    "unitsPerBox": 24
  },
  "GHJ0003": {
    "code": "GHJ0003",
    "name": "GHEE 200ML (PETJAR)",
    "unitsPerBox": 60
  },
  "GHJ0004": {
    "code": "GHJ0004",
    "name": "GHEE 500ML (PET JAR)",
    "unitsPerBox": 24
  },
  "GHP0004": {
    "code": "GHP0004",
    "name": "GHEE 500ML (POUCH)",
    "unitsPerBox": 24
  },
  "GHP0005": {
    "code": "GHP0005",
    "name": "GHEE 1 L (PILLOW POUCH)",
    "unitsPerBox": 12
  },
  "GHJ0005": {
    "code": "GHJ0005",
    "name": "GHEE 1LTR (PET JAR)",
    "unitsPerBox": 12
  },
  "ICDUST001": {
    "code": "ICDUST001",
    "name": "DUET CAPELLA BAR - 80ML (BUTTER SCOTCH AND VANILLA)",
    "unitsPerBox": 20
  },
  "CHDC008": {
    "code": "CHDC008",
    "name": "DARK CHOCOLATE 70 PER HAZELNUT - 80GM",
    "unitsPerBox": 10
  },
  "CHDC007": {
    "code": "CHDC007",
    "name": "DARK CHOCOLATE 70 PER FRUIT AND NUT - 80GM",
    "unitsPerBox": 10
  },
  "CHDC006": {
    "code": "CHDC006",
    "name": "DARK CHOCOLATE 70 PER CLASSIC - 80GM",
    "unitsPerBox": 10
  },
  "CHMC004": {
    "code": "CHMC004",
    "name": "MILK CHOCOLATE CLASSIC - 80GM",
    "unitsPerBox": 10
  },
  "CHDC001": {
    "code": "CHDC001",
    "name": "DARK CHOCOLATE 55 PER CLASSIC - 40GM",
    "unitsPerBox": 20
  },
  "PAR0004": {
    "code": "PAR0004",
    "name": "WHEAT PAROTA",
    "unitsPerBox": 20
  },
  "PAR0002": {
    "code": "PAR0002",
    "name": "COIN PAROTA",
    "unitsPerBox": 40
  },
  "CHA0001": {
    "code": "CHA0001",
    "name": "CHAPATHI",
    "unitsPerBox": 30
  }
};

export const BOX_QTY_BY_NAME: Record<string, BoxQtyEntry> = {
  "yoghurt strawberry 100gm": {
    "code": "FYS0001",
    "name": "YOGHURT STRAWBERRY 100GM",
    "unitsPerBox": 36
  },
  "pouch curd 400gm": {
    "code": "PCD0010",
    "name": "POUCH CURD 400GM",
    "unitsPerBox": 25
  },
  "set curd 1kg (bucket)": {
    "code": "SCD0006",
    "name": "SET CURD 1KG (BUCKET)",
    "unitsPerBox": 8
  },
  "set curd 400gm": {
    "code": "SCD0005",
    "name": "SET CURD 400GM",
    "unitsPerBox": 12
  },
  "greek yoghurt 100gm": {
    "code": "GRY0001",
    "name": "GREEK YOGHURT 100GM",
    "unitsPerBox": 36
  },
  "shrikhand mango 100gm": {
    "code": "SHM0002",
    "name": "SHRIKHAND MANGO 100GM",
    "unitsPerBox": 24
  },
  "cream cheese 200gm": {
    "code": "CCM0003",
    "name": "CREAM CHEESE 200GM",
    "unitsPerBox": 24
  },
  "paneer 200gm": {
    "code": "PAN0003",
    "name": "PANEER 200GM",
    "unitsPerBox": 50
  },
  "cheese slice 100gm": {
    "code": "CSE0004",
    "name": "CHEESE SLICE 100GM",
    "unitsPerBox": 120
  },
  "probotic curd 400gm": {
    "code": "SCD0013",
    "name": "PROBOTIC CURD 400GM",
    "unitsPerBox": 12
  },
  "yoghurt blueberry 100gm": {
    "code": "FYB0001",
    "name": "YOGHURT BLUEBERRY 100GM",
    "unitsPerBox": 36
  },
  "cheese slice 200gm": {
    "code": "CSE0001",
    "name": "CHEESE SLICE 200GM",
    "unitsPerBox": 60
  },
  "tofu paneer 200gm": {
    "code": "PANTF01",
    "name": "TOFU PANEER 200GM",
    "unitsPerBox": 40
  },
  "pouch curd 200gm": {
    "code": "PCD0001",
    "name": "POUCH CURD 200GM",
    "unitsPerBox": 50
  },
  "yoghurt mango 100gm": {
    "code": "FYM0001",
    "name": "YOGHURT MANGO 100GM",
    "unitsPerBox": 36
  },
  "cheese spread natural 200gm": {
    "code": "CSN0001",
    "name": "CHEESE SPREAD NATURAL 200GM",
    "unitsPerBox": 24
  },
  "high protein paneer 200gm": {
    "code": "PAN0032",
    "name": "HIGH PROTEIN PANEER 200GM",
    "unitsPerBox": 50
  },
  "skyr 700gm": {
    "code": "SKYR0007",
    "name": "SKYR 700GM",
    "unitsPerBox": 12
  },
  "greek yoghurt blueberry 100gm": {
    "code": "GRY0008",
    "name": "GREEK YOGHURT BLUEBERRY 100GM",
    "unitsPerBox": 36
  },
  "skyr blueberry - 225 gm": {
    "code": "SKYR0009",
    "name": "SKYR BLUEBERRY - 225 GM",
    "unitsPerBox": 24
  },
  "greek yoghurt blueberry 225gm": {
    "code": "GRY0010",
    "name": "GREEK YOGHURT BLUEBERRY 225GM",
    "unitsPerBox": 24
  },
  "probotic curd 200gm": {
    "code": "SCD0012",
    "name": "PROBOTIC CURD 200GM",
    "unitsPerBox": 24
  },
  "malabar parota": {
    "code": "PAR0001",
    "name": "MALABAR PAROTA",
    "unitsPerBox": 20
  },
  "batter 1kg": {
    "code": "BAT0001",
    "name": "BATTER 1KG",
    "unitsPerBox": 12
  },
  "khova 200gm": {
    "code": "KHO0001",
    "name": "KHOVA 200GM",
    "unitsPerBox": 20
  },
  "greek yoghurt - 700gm": {
    "code": "GRY0009",
    "name": "GREEK YOGHURT - 700gm",
    "unitsPerBox": 12
  },
  "high protein paneer 500gm": {
    "code": "PAN0040",
    "name": "HIGH PROTEIN PANEER 500GM",
    "unitsPerBox": 24
  },
  "butter chiplet sp (10*10g=100g)": {
    "code": "TAB0007",
    "name": "BUTTER CHIPLET SP (10*10g=100g)",
    "unitsPerBox": 48
  },
  "pro biotic curd 1 kg": {
    "code": "SCD0019",
    "name": "PRO BIOTIC CURD 1 KG",
    "unitsPerBox": 8
  },
  "uht cream 250ml": {
    "code": "CRE0010",
    "name": "UHT CREAM 250ML",
    "unitsPerBox": 32
  },
  "mishti doi 100gm": {
    "code": "MID0002",
    "name": "MISHTI DOI 100GM",
    "unitsPerBox": 36
  },
  "cheese cubes 200gm": {
    "code": "CCS0002",
    "name": "CHEESE CUBES 200GM",
    "unitsPerBox": 60
  },
  "shrikhand ellachi 100gm": {
    "code": "SHE0002",
    "name": "SHRIKHAND ELLACHI 100GM",
    "unitsPerBox": 24
  },
  "skyr 100gm": {
    "code": "SKYR0001",
    "name": "SKYR 100GM",
    "unitsPerBox": 36
  },
  "paneer 500gm": {
    "code": "PAN0002",
    "name": "PANEER 500GM",
    "unitsPerBox": 24
  },
  "yoghurt peach 100gm": {
    "code": "FYP0001",
    "name": "YOGHURT PEACH 100GM",
    "unitsPerBox": 36
  },
  "set curd 200gm": {
    "code": "SCD0004",
    "name": "SET CURD 200GM",
    "unitsPerBox": 24
  },
  "greek yoghurt 225gm": {
    "code": "GRY0006",
    "name": "GREEK YOGHURT 225GM",
    "unitsPerBox": 24
  },
  "skyr 225gm": {
    "code": "SKYR0005",
    "name": "SKYR 225GM",
    "unitsPerBox": 24
  },
  "uht double toned milk-1 ltr (mmd)": {
    "code": "MKP0013",
    "name": "UHT DOUBLE TONED MILK-1 LTR (MMD)",
    "unitsPerBox": 12
  },
  "scm 200gm": {
    "code": "SCM0001",
    "name": "SCM 200GM",
    "unitsPerBox": 48
  },
  "lactose free toned milk 250ml": {
    "code": "MKP0018",
    "name": "LACTOSE FREE TONED MILK 250ML",
    "unitsPerBox": 32
  },
  "uht toned milk - 1ltr (mmd)": {
    "code": "MKP0014",
    "name": "UHT TONED MILK - 1LTR (MMD)",
    "unitsPerBox": 12
  },
  "paneer 1kg": {
    "code": "PAN0001",
    "name": "PANEER 1KG",
    "unitsPerBox": 12
  },
  "table butter 100gm": {
    "code": "TAB0001",
    "name": "TABLE BUTTER 100GM",
    "unitsPerBox": 150
  },
  "skyr blueberry - 100 gm": {
    "code": "SKYR0008",
    "name": "SKYR BLUEBERRY - 100 GM",
    "unitsPerBox": 36
  },
  "mozzarella diced 200gm": {
    "code": "MOZ0025",
    "name": "MOZZARELLA DICED 200GM",
    "unitsPerBox": 54
  },
  "red rice batter-1 kg": {
    "code": "BAT0004",
    "name": "RED RICE BATTER-1 KG",
    "unitsPerBox": 20
  },
  "cooking butter 500gm": {
    "code": "COB0003",
    "name": "COOKING BUTTER 500GM",
    "unitsPerBox": 30
  },
  "cooking butter 100gm": {
    "code": "COB0001",
    "name": "COOKING BUTTER 100GM",
    "unitsPerBox": 150
  },
  "cheese block 200gm": {
    "code": "CSB0002",
    "name": "CHEESE BLOCK 200GM",
    "unitsPerBox": 60
  },
  "badam pista 120 ml": {
    "code": "ICPBCO003",
    "name": "BADAM PISTA 120 ML",
    "unitsPerBox": 20
  },
  "banana caramel 90 ml": {
    "code": "ICBACO001",
    "name": "BANANA CARAMEL 90 ML",
    "unitsPerBox": 20
  },
  "chocolate 120 ml": {
    "code": "ICCHCO005",
    "name": "CHOCOLATE 120 ML",
    "unitsPerBox": 20
  },
  "rnd. sandwich - chocolate 80ml": {
    "code": "ICCHSW003",
    "name": "RND. SANDWICH - CHOCOLATE 80ML",
    "unitsPerBox": 24
  },
  "mango 500ml tub": {
    "code": "ICMAFT001",
    "name": "MANGO 500ML TUB",
    "unitsPerBox": 30
  },
  "choco bar - almond 60ml": {
    "code": "ICCAST001",
    "name": "CHOCO BAR - ALMOND 60ML",
    "unitsPerBox": 24
  },
  "greek yoghurt -cereals 100gm": {
    "code": "GRY0004",
    "name": "GREEK YOGHURT -CEREALS 100GM",
    "unitsPerBox": 36
  },
  "high protein cheddar cheese 200gm": {
    "code": "CHE0012",
    "name": "HIGH PROTEIN CHEDDAR CHEESE 200GM",
    "unitsPerBox": 50
  },
  "mozzarella shredded 200gm": {
    "code": "MOZ0024",
    "name": "MOZZARELLA SHREDDED 200GM",
    "unitsPerBox": 54
  },
  "greek yoghurt -honey and fig 100gm": {
    "code": "GRY0005",
    "name": "GREEK YOGHURT -HONEY AND FIG 100GM",
    "unitsPerBox": 36
  },
  "table butter tub 200gm": {
    "code": "TAB0023",
    "name": "TABLE BUTTER TUB 200GM",
    "unitsPerBox": 24
  },
  "mozzarella shredded 500gm": {
    "code": "MOZ0005",
    "name": "MOZZARELLA SHREDDED 500GM",
    "unitsPerBox": 20
  },
  "duet capella bar - 80ml(chocolate and vanilla)": {
    "code": "ICDUST002",
    "name": "DUET CAPELLA BAR - 80ML(CHOCOLATE AND VANILLA)",
    "unitsPerBox": 20
  },
  "dulce de leche 500ml tub": {
    "code": "ICLIFT001",
    "name": "DULCE DE LECHE 500ML TUB",
    "unitsPerBox": 30
  },
  "scm 395gm": {
    "code": "SCM0003",
    "name": "SCM 395GM",
    "unitsPerBox": 36
  },
  "mozzarella cheese 200gm": {
    "code": "MOZ0001",
    "name": "MOZZARELLA CHEESE 200GM",
    "unitsPerBox": 60
  },
  "paneer cubes frozen 200gm": {
    "code": "PAN0008",
    "name": "PANEER CUBES FROZEN 200GM",
    "unitsPerBox": 54
  },
  "dairy whitner 500 gm": {
    "code": "DWR0003",
    "name": "DAIRY WHITNER 500 GM",
    "unitsPerBox": 24
  },
  "ghee 200ml (petjar)": {
    "code": "GHJ0003",
    "name": "GHEE 200ML (PETJAR)",
    "unitsPerBox": 60
  },
  "ghee 500ml (pet jar)": {
    "code": "GHJ0004",
    "name": "GHEE 500ML (PET JAR)",
    "unitsPerBox": 24
  },
  "ghee 500ml (pouch)": {
    "code": "GHP0004",
    "name": "GHEE 500ML (POUCH)",
    "unitsPerBox": 24
  },
  "ghee 1 l (pillow pouch)": {
    "code": "GHP0005",
    "name": "GHEE 1 L (PILLOW POUCH)",
    "unitsPerBox": 12
  },
  "ghee 1ltr (pet jar)": {
    "code": "GHJ0005",
    "name": "GHEE 1LTR (PET JAR)",
    "unitsPerBox": 12
  },
  "duet capella bar - 80ml (butter scotch and vanilla)": {
    "code": "ICDUST001",
    "name": "DUET CAPELLA BAR - 80ML (BUTTER SCOTCH AND VANILLA)",
    "unitsPerBox": 20
  },
  "dark chocolate 70 per hazelnut - 80gm": {
    "code": "CHDC008",
    "name": "DARK CHOCOLATE 70 PER HAZELNUT - 80GM",
    "unitsPerBox": 10
  },
  "dark chocolate 70 per fruit and nut - 80gm": {
    "code": "CHDC007",
    "name": "DARK CHOCOLATE 70 PER FRUIT AND NUT - 80GM",
    "unitsPerBox": 10
  },
  "dark chocolate 70 per classic - 80gm": {
    "code": "CHDC006",
    "name": "DARK CHOCOLATE 70 PER CLASSIC - 80GM",
    "unitsPerBox": 10
  },
  "milk chocolate classic - 80gm": {
    "code": "CHMC004",
    "name": "MILK CHOCOLATE CLASSIC - 80GM",
    "unitsPerBox": 10
  },
  "dark chocolate 55 per classic - 40gm": {
    "code": "CHDC001",
    "name": "DARK CHOCOLATE 55 PER CLASSIC - 40GM",
    "unitsPerBox": 20
  },
  "wheat parota": {
    "code": "PAR0004",
    "name": "WHEAT PAROTA",
    "unitsPerBox": 20
  },
  "Milky Mist High Protein 25g Pro Milk 250.0 ml": {
    "code": "MKP0024",
    "name": "HP MILK",
    "unitsPerBox": 32
  },
  "coin parota": {
    "code": "PAR0002",
    "name": "COIN PAROTA",
    "unitsPerBox": 40
  },
  "chapathi": {
    "code": "CHA0001",
    "name": "CHAPATHI",
    "unitsPerBox": 30
  }
};

/**
 * Normalizes SKU string for fuzzy matching
 */
function normalizeSku(str: string): string {
  return (str || "")
    .toLowerCase()
    .replace(/^milky\s*mist\s*/i, "")
    .replace(/[\(\)\[\]\-_]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Looks up Box Qty details for a given SKU string or SKU Code.
 * Checks direct code, MMD mapped code, normalized name, and partial match.
 */
// Called per row on large tables — cache the answer per input and normalize
// the BOX_QTY_BY_NAME keys only once.
const boxCache = new Map<string, BoxQtyEntry | null>();
let normalizedBoxKeys: { normKey: string; entry: BoxQtyEntry }[] | null = null;

export function lookupBoxQty(skuOrCode: string): BoxQtyEntry | null {
  if (!skuOrCode) return null;
  const cached = boxCache.get(skuOrCode);
  if (cached !== undefined) return cached;
  const result = resolveBoxQty(skuOrCode);
  boxCache.set(skuOrCode, result);
  return result;
}

function resolveBoxQty(skuOrCode: string): BoxQtyEntry | null {
  const raw = skuOrCode.trim();
  const upperCode = raw.toUpperCase();

  // 1. Direct SKU Code match (e.g. ICCAST001, PAN0003)
  if (BOX_QTY_BY_CODE[upperCode]) {
    return BOX_QTY_BY_CODE[upperCode];
  }

  // 2. Direct Name match
  const lowerName = raw.toLowerCase();
  if (BOX_QTY_BY_NAME[lowerName]) {
    return BOX_QTY_BY_NAME[lowerName];
  }

  // 3. Resolve through MMD Mapping first
  const mmd = lookupMmd(raw);
  if (mmd && mmd.code) {
    const mmdUpper = mmd.code.trim().toUpperCase();
    if (BOX_QTY_BY_CODE[mmdUpper]) {
      return BOX_QTY_BY_CODE[mmdUpper];
    }
    if (mmd.name && BOX_QTY_BY_NAME[mmd.name.trim().toLowerCase()]) {
      return BOX_QTY_BY_NAME[mmd.name.trim().toLowerCase()];
    }
  }

  // 4. Normalized fuzzy search across BOX_QTY_BY_NAME
  const normRaw = normalizeSku(raw);
  if (!normalizedBoxKeys) {
    normalizedBoxKeys = Object.entries(BOX_QTY_BY_NAME).map(([key, entry]) => ({ normKey: normalizeSku(key), entry }));
  }
  for (const { normKey, entry } of normalizedBoxKeys) {
    if (normKey === normRaw || normRaw.includes(normKey) || normKey.includes(normRaw)) {
      return entry;
    }
  }

  return null;
}

/**
 * Format the box count given units and unitsPerBox.
 * e.g. 48 units @ 24/bx -> "2 boxes"
 *      50 units @ 24/bx -> "2.1 boxes"
 */
export function formatBoxQty(units: number, unitsPerBox: number | null | undefined): string {
  if (!units || !unitsPerBox || unitsPerBox <= 0) return "—";
  const boxes = units / unitsPerBox;
  if (Number.isInteger(boxes)) {
    return String(boxes) + " " + (boxes === 1 ? "box" : "boxes");
  }
  return boxes.toFixed(1) + " boxes";
}

/**
 * Compact box badge string, e.g. "2 bxs" or "2.1 bxs"
 */
export function formatBoxBadge(units: number, unitsPerBox: number | null | undefined): string {
  if (!units || !unitsPerBox || unitsPerBox <= 0) return "—";
  const boxes = units / unitsPerBox;
  if (Number.isInteger(boxes)) {
    return String(boxes) + " " + (boxes === 1 ? "bx" : "bxs");
  }
  return boxes.toFixed(1) + " bxs";
}

/**
 * Calculate numerical boxes (e.g. for aggregation)
 */
export function calculateBoxCount(units: number, unitsPerBox: number | null | undefined): number {
  if (!units || !unitsPerBox || unitsPerBox <= 0) return 0;
  return +(units / unitsPerBox).toFixed(2);
}
