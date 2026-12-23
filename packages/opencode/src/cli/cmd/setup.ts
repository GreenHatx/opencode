import { cmd } from "./cmd"
import { UI } from "../ui"
import { EnterpriseSetup } from "../enterprise-setup"

export const SetupCommand = cmd({
  command: "setup",
  describe: "connect your organization's AI gateway",
  handler: async () => {
    if (!process.stdin.isTTY || !process.stdout.isTTY) {
      UI.error("opencode setup asks for the gateway details and needs an interactive terminal")
      process.exitCode = 1
      return
    }
    // Edit the config that is already in effect rather than writing a second one beside it.
    const found = await EnterpriseSetup.existing()
    if (!(await EnterpriseSetup.run(found?.file))) process.exitCode = 130
  },
})
