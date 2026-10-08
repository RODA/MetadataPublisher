# Public runtime parity fixtures

These synthetic files contain four observations and five variables. They contain
no personal or ESS data. Both application consumers read every cell and metadata
field, exercise edits and failures, and save/reopen the resulting XML.

`study.xml` embeds a genuine gzip-compressed R serialization containing numeric,
text, haven-labelled and declared vectors, Unicode, empty strings, ordinary NA,
missing ranges and missing sentinel codes. `expected.json` is the native R reader's
columnar result. Regenerate both from the repository root with the bundled launcher:

```bash
R-runtime/bin/R --vanilla --slave -f tests/runtime-parity-fixture.R --args tests/fixtures/runtime-parity
```

`study.sav` is a genuine SPSS file with corresponding values and missing metadata.
It was generated using pandas and pyreadstat; these are needed only to regenerate
the fixture, not to run the tests:

```python
import pandas as pd
import pyreadstat

frame = pd.DataFrame({
    "id": [1.0, 2.0, 3.0, 4.0],
    "text": ["România", "", "quoted & <value>", "last"],
    "decimal": [1.25, 2.5, float("nan"), 4.75],
    "labelled": [1.25, float("nan"), 97.0, 99.0],
    "declared": [1.0, 97.0, 99.0, float("nan")],
})
pyreadstat.write_sav(
    frame, "tests/fixtures/runtime-parity/study.sav",
    column_labels=["Label " + name for name in frame.columns],
    variable_value_labels={"labelled": {1.25: "Yes", 99.0: "Unknown"}},
    missing_ranges={name: [{"lo": 97.0, "hi": 98.0}, 99.0]
                    for name in ["labelled", "declared"]},
)
```

Separate SPSS imports assign fresh variable IDs. The parity smoke compares all
other fields and checks that each import retains its own IDs after Save/reopen.
XML fixtures have explicit IDs and are compared without normalization.
