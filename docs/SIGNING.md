# Signing Quartet Office for Windows

**Status: unsigned and not used for the current distribution.** Quartet Office
3.0.0 is source-only, so the project publishes no executables to sign. Builds
made with `build.cmd` use `signExecutable: false`; Smart App Control or antivirus
software may still warn. This note is the decision guide for a future signed
binary release; no certificate or signing account is configured in the
repository.

SmartScreen reputation is separate from signing. A new signed publisher can
still see warnings for days or weeks until enough clean installs accumulate.
There is no purchase that guarantees an immediate warning-free launch.

## Options at a glance

| Option | Cost | Fit for this project | SmartScreen |
| --- | --- | --- | --- |
| **SignPath Foundation** (free OSS signing) | **$0** for accepted open-source projects | Best fit if Quartet stays public and you accept SignPath's OSS terms and build-in-CI model | Builds reputation; no instant bypass |
| **Azure Artifact Signing** (formerly Trusted Signing) | **$9.99/month** Basic (5,000 signatures), **$99.99/month** Premium (100,000) | Easiest managed key if you are eligible; no USB token | Builds reputation; no instant bypass |
| **OV certificate** from a public CA | From about **$129/year** (SSL.com list) plus a hardware token/cloud HSM depending on the CA | Full control of publisher identity; more setup | Builds reputation; no instant bypass |
| **EV certificate** | From about **$349/year** plus token/HSM | Not worth it solely for SmartScreen; EV no longer bypasses warnings | Builds reputation; no instant bypass |
| **Microsoft Store (MSIX)** | Free re-signing | Requires repackaging as MSIX and Store review; not the current NSIS/portable flow | No SmartScreen warning during Store install |

Prices checked 6 December 2026. They change; confirm with the provider before
buying.

## Recommended: SignPath Foundation (free)

[SignPath Foundation](https://signpath.org/) provides code signing for
open-source projects at no charge. It verifies that the binary came from the
public repository and signs it with SignPath's certificate and HSM. It is an
application/approval process, not a self-serve certificate.

1. Keep the repository public and make a normal unsigned release first.
2. Apply at <https://signpath.org/> with the repository URL and a short
   description of Quartet Office. SignPath reviews the project and its build.
3. After acceptance, connect the GitHub repository in SignPath and add its
   GitHub App/action. The build must produce the portable exe and the setup in
   CI, then submit both to SignPath for signing.
4. Download the signed artifacts from SignPath and attach those to the GitHub
   release. Do not sign only the outer setup: the portable exe, the setup and
   the uninstaller should all be covered.
5. Verify on Windows:

   ```powershell
   signtool verify /pa /v "Quartet Office.exe"
   signtool verify /pa /v "Quartet Office Setup 3.0.0.exe"
   Get-AuthenticodeSignature "Quartet Office Setup 3.0.0.exe" | Format-List
   ```

SignPath's certificate identifies SignPath Foundation, not "Quartet Office".
That is normal for this programme. SmartScreen reputation is tied to that
publisher and still accumulates over time.

## Paid managed option: Azure Artifact Signing

Microsoft renamed Trusted Signing to **Azure Artifact Signing** in 2026. It uses
a paid Azure subscription, a validated identity, a certificate profile and
Microsoft-managed HSMs. No `.pfx` or USB token is stored locally.

- Basic: **$9.99/month** for up to 5,000 signatures; $0.005 per extra.
- Premium: **$99.99/month** for up to 100,000 signatures.
- Public Trust eligibility: organizations in the USA, Canada, EU and UK;
  individual developers currently only in the USA and Canada.
- Identity validation commonly takes 1–20 business days.
- It issues an OV-type certificate, not EV, and does not provide instant
  SmartScreen trust.

The installed electron-builder is 26.18 and supports `win.azureSignOptions`.
A future signing change would remove `signExecutable: false` from
`desktop/package-apps.js` and `desktop/package-installers.js`, then add:

```js
win: {
  azureSignOptions: {
    publisherName: "CN=Your legal name, O=Your organization, C=US",
    endpoint: "https://eus.codesigning.azure.net/",
    certificateProfileName: "quartet-office",
    codeSigningAccountName: "quartet-signing"
  }
}
```

`publisherName` must exactly match the certificate subject. Authentication uses
`AZURE_TENANT_ID`, `AZURE_CLIENT_ID` and `AZURE_CLIENT_SECRET` (or another
supported Entra credential) in CI secrets. Never commit them.

## Certificate option (OV or EV)

A traditional code-signing certificate is issued to your legal identity by a
public CA. Since 2023 the private key must live on a FIPS hardware token or a
CA cloud HSM, so budget for the token/subscription as well as the certificate.

- OV is enough for normal Windows distribution; list prices start around
  $129/year, but renewal/term and token costs vary by CA.
- EV costs more (roughly $349+/year) and still does **not** skip SmartScreen
  warnings.
- Configure electron-builder with the CA's `signtool`/HSM instructions or a
  `CSC_LINK`/`CSC_KEY_PASSWORD` pair for a PFX where the CA permits it. Keep the
  token/PFX and password out of the repository and CI logs.

## What I need from you to wire it up

Choose one path and provide only the non-secret setup details:

1. **SignPath**: the public repo is enough to apply; after acceptance I need the
   SignPath project/organization slug and permission to add its GitHub action.
2. **Azure**: Azure tenant/subscription access, the validated publisher legal
   name, account name, certificate-profile name and region/endpoint. Put the
   three Entra values in GitHub Actions secrets, not in chat.
3. **CA certificate**: the CA, product (OV/EV), publisher legal name and whether
   it uses a hardware token or cloud HSM.

Until one of those exists, the honest release state is **unsigned**. The 3.0.0
release has no binary assets, so there is no `SHA256SUMS.txt` to publish. Keep
the SmartScreen and source-build note in the README.

## References

- Microsoft, code signing options:
  <https://learn.microsoft.com/en-us/windows/apps/package-and-deploy/code-signing-options>
- Azure Artifact Signing pricing:
  <https://azure.microsoft.com/en-us/pricing/details/artifact-signing/>
- SignPath Foundation: <https://signpath.org/>
- electron-builder Windows signing:
  <https://www.electron.build/docs/features/code-signing/code-signing-win/>
