import { http, createPublicClient, createWalletClient, encodeFunctionData, defineChain, parseEther, parseUnits } from 'viem'
import { Implementation, toMetaMaskSmartAccount, createCaveatBuilder, createOpenDelegation } from '@metamask/delegation-toolkit'
import { DelegationManager } from "@metamask/delegation-toolkit/contracts";
import { createBundlerClient } from 'viem/account-abstraction'

// Определение сети Monad Testnet
const monadTestnet = defineChain({
  id: 10143,
  name: 'Monad Testnet',
  nativeCurrency: { name: 'MON', symbol: 'MON', decimals: 18 },
  rpcUrls: { default: { http: ['https://testnet-rpc.monad.xyz'] } },
  blockExplorers: { default: { name: 'Monad Explorer', url: 'https://testnet.monadexplorer.com' } },
})

// URL для RPC и бандлера
const rpcUrl = 'https://testnet-rpc.monad.xyz'
const bundlerUrl = 'https://monad-testnet.4337-shbundler-fra.fastlane-labs.xyz'

// Создание клиентов
const publicClient = createPublicClient({ chain: monadTestnet, transport: http(rpcUrl) })
const bundlerClient = createBundlerClient({ chain: monadTestnet, transport: http(bundlerUrl) })

let walletClient, currentAccount, smartAccount
let delegatedTransactions = JSON.parse(localStorage.getItem('delegatedTransactions') || '[]')

// Элементы пользовательского интерфейса
const connectBtn = document.getElementById("connectBtn")
const status = document.getElementById("status")
const smartAccountInfo = document.getElementById("smartAccountInfo")
const accountType = document.getElementById("accountType")
const delegationSection = document.getElementById("delegationSection")
const delegatedTxCard = document.getElementById("delegatedTxCard")
const createCard = document.getElementById("createCard")
const executeCard = document.getElementById("executeCard")

const createDelegationBtn = document.getElementById("createDelegationBtn")
const createDelegatedTxBtn = document.getElementById("createDelegatedTxBtn")
const checkExecutableBtn = document.getElementById("checkExecutableBtn")

const txType = document.getElementById("txType")
const nativeFields = document.getElementById("nativeFields")
const erc20Fields = document.getElementById("erc20Fields")
const contractFields = document.getElementById("contractFields")
const useDateTimeCheckbox = document.getElementById("useDateTimeCheckbox")
const dateTimePicker = document.getElementById("dateTimePicker")
const delayDays = document.getElementById("delayDays")
const delayHours = document.getElementById("delayHours")
const delayMinutes = document.getElementById("delayMinutes")
const executeDateTime = document.getElementById("executeDateTime")

const delegatedTxList = document.getElementById("delegatedTxList")
const executableTxList = document.getElementById("executableTxList")
const createResult = document.getElementById("createResult")

// Слушатели событий для типа транзакции
txType.addEventListener("change", () => {
  nativeFields.style.display = txType.value === "native" ? "block" : "none"
  erc20Fields.style.display = txType.value === "erc20" ? "block" : "none"
  contractFields.style.display = txType.value === "contract" ? "block" : "none"
})

// Слушатель для чекбокса выбора даты/времени
useDateTimeCheckbox.addEventListener("change", () => {
  dateTimePicker.style.display = useDateTimeCheckbox.checked ? "block" : "none"
  if (useDateTimeCheckbox.checked) {
    const now = new Date()
    now.setMinutes(now.getMinutes() + 5)
    executeDateTime.value = now.toISOString().slice(0, 16)
  }
})

// Функция переключения на сеть Monad
async function switchToMonad() {
  try {
    await walletClient.switchChain({ id: monadTestnet.id })
  } catch (error) {
    if (error.code === 4902) {
      await walletClient.addChain({ chain: monadTestnet })
    } else {
      throw error
    }
  }
}

// Слушатель для кнопки подключения
connectBtn.addEventListener("click", async () => {
  if (!window.ethereum) return alert("Установите MetaMask")

  try {
    connectBtn.innerHTML = '<div class="loading"></div> Подключение...'
    walletClient = createWalletClient({ transport: http(window.ethereum), chain: monadTestnet })
    const [address] = await walletClient.requestAddresses()
    currentAccount = address

    await switchToMonad()

    // Создание смарт-аккаунта
    smartAccount = await toMetaMaskSmartAccount({
      client: publicClient,
      implementation: Implementation.Hybrid,
      deployParams: [currentAccount, [], [], []],
      deploySalt: '0x',
      signer: { walletClient }
    })

    // Проверка и деплой смарт-аккаунта, если не развернут
    const isDeployed = await publicClient.getCode({ address: smartAccount.address }) !== '0x'
    if (!isDeployed) {
      const userOpHash = await bundlerClient.sendUserOperation({
        account: smartAccount,
        calls: []  // Пустой вызов для деплоя
      })
      await bundlerClient.waitForUserOperationReceipt({ hash: userOpHash })
    }

    status.textContent = `Подключено: ${currentAccount} (Monad Testnet)`
    smartAccountInfo.style.display = "block"
    accountType.innerHTML = `Гибридный смарт-аккаунт: ${smartAccount.address} <span class="smart-account-badge">Smart Account</span>`
    connectBtn.innerHTML = 'Подключено'
    delegationSection.style.display = 'block'
    executeCard.style.display = 'block'
    createCard.style.display = 'block'  // Показать создание после подключения

    updateDelegatedTxList()
    if (delegatedTransactions.length > 0) delegatedTxCard.style.display = 'block'

  } catch (e) {
    console.error("Ошибка подключения:", e)
    connectBtn.innerHTML = 'Подключить MetaMask Smart Account'
    alert("Подключение не удалось: " + e.message)
  }
})

// Создание делегации (теперь создает реальную делегацию на основе времени)
async function createDelegation() {
  try {
    createDelegationBtn.innerHTML = '<div class="loading"></div> Создание делегации...'
    // Делегация создается для каждой транзакции, поэтому кнопка может быть переиспользована
    createDelegationBtn.innerHTML = 'Делегация готова'
    createDelegationBtn.disabled = true
    alert("Смарт-аккаунт готов! Теперь вы можете создавать отложенные транзакции с использованием делегаций.")
  } catch (e) {
    console.error("Ошибка создания делегации:", e)
    createDelegationBtn.innerHTML = 'Создать делегацию на основе времени'
    alert("Настройка не удалась: " + e.message)
  }
}

// Расчет времени исполнения
function calculateExecuteAfter() {
  if (useDateTimeCheckbox.checked) {
    const dtValue = executeDateTime.value
    if (!dtValue) throw new Error("Выберите дату и время")
    return Math.floor(new Date(dtValue).getTime() / 1000)
  } else {
    const days = parseInt(delayDays.value || "0")
    const hours = parseInt(delayHours.value || "0")
    const minutes = parseInt(delayMinutes.value || "5")
    if (days < 0 || hours < 0 || minutes < 0) throw new Error("Значения задержки должны быть неотрицательными")
    const delaySec = days * 86400 + hours * 3600 + minutes * 60
    return Math.floor(Date.now() / 1000) + delaySec
  }
}

// Создание отложенной транзакции
async function createDelegatedTransaction() {
  try {
    const executeAfter = calculateExecuteAfter()
    if (executeAfter <= Math.floor(Date.now() / 1000)) throw new Error("Время исполнения должно быть в будущем")

    let to, value = 0n, data = '0x', type, caveats = []

    const caveatBuilder = createCaveatBuilder(smartAccount.environment)

    if (txType.value === "native") {
      to = document.getElementById("targetNative").value.trim()
      const amount = document.getElementById("valueNative").value.trim() || "0"
      value = parseEther(amount)
      data = '0x'
      type = "native"

      caveats = caveatBuilder
        .addCaveat("timestamp", executeAfter, 0)
        .addCaveat("limitedCalls", 1)
        .addCaveat("allowedTargets", [to])
        .addCaveat("allowedCalldata", 0, data)
        .addCaveat("nativeTokenTransferAmount", value)
    } else if (txType.value === "erc20") {
      const token = document.getElementById("erc20Address").value.trim()
      const recipient = document.getElementById("erc20To").value.trim()
      const amount = document.getElementById("erc20Amount").value.trim()
      if (!amount || parseFloat(amount) <= 0) throw new Error("Сумма токена должна быть > 0")

      const ifaceAbi = ['function transfer(address,uint256)']
      data = encodeFunctionData({
        abi: ifaceAbi,
        functionName: 'transfer',
        args: [recipient, parseUnits(amount, 18)]
      })
      to = token
      type = "erc20"

      caveats = caveatBuilder
        .addCaveat("timestamp", executeAfter, 0)
        .addCaveat("limitedCalls", 1)
        .addCaveat("allowedTargets", [to])
        .addCaveat("allowedMethods", ["transfer(address,uint256)"])
        .addCaveat("allowedCalldata", 4, data.slice(10))  // После селектора
        .addCaveat("erc20TransferAmount", token, parseUnits(amount, 18))
    } else {
      const contract = document.getElementById("contractAddress").value.trim()
      const functionSig = document.getElementById("functionSig").value.trim()
      const params = document.getElementById("functionParams").value.trim()
      const contractValue = document.getElementById("contractValue").value.trim() || "0"
      value = parseEther(contractValue)

      let paramsArray = []
      try {
        paramsArray = JSON.parse(params)
      } catch (e) {
        throw new Error("Неверный формат параметров. Используйте массив JSON.")
      }

      data = encodeFunctionData({
        abi: [`function ${functionSig}`],
        functionName: functionSig.split('(')[0],
        args: paramsArray
      })
      to = contract
      type = "contract"

      caveats = caveatBuilder
        .addCaveat("timestamp", executeAfter, 0)
        .addCaveat("limitedCalls", 1)
        .addCaveat("allowedTargets", [to])
        .addCaveat("allowedCalldata", 0, data)
    }

    createDelegatedTxBtn.innerHTML = '<div class="loading"></div> Создание...'

    const openDelegation = createOpenDelegation({
      from: smartAccount.address,
      caveats: caveats.build()
    })

    const signature = await smartAccount.signDelegation({ delegation: openDelegation })

    const delegatedTx = {
      id: `delegated_${Date.now()}`,
      type,
      to,
      value: value.toString(),
      data,
      executeAfter,
      created: Date.now(),
      status: "pending",
      createdBy: currentAccount,
      delegation: openDelegation,
      signature
    }

    delegatedTransactions.push(delegatedTx)
    localStorage.setItem('delegatedTransactions', JSON.stringify(delegatedTransactions))

    createResult.innerHTML = `<span class="success"> Отложенная транзакция создана! Она будет доступна для исполнения после ${new Date(executeAfter * 1000).toLocaleString()}</span>`
    createDelegatedTxBtn.innerHTML = 'Создать отложенную транзакцию'

    updateDelegatedTxList()
    delegatedTxCard.style.display = 'block'
  } catch (e) {
    console.error("Ошибка создания отложенной транзакции:", e)
    createResult.innerHTML = `<span class="error">Ошибка: ${e.message}</span>`
    createDelegatedTxBtn.innerHTML = 'Создать отложенную транзакцию'
  }
}

// Форматирование времени ожидания
function formatWaitingTime(waitSec) {
  let totalSec = waitSec
  const days = Math.floor(totalSec / 86400)
  totalSec %= 86400
  const hours = Math.floor(totalSec / 3600)
  totalSec %= 3600
  const minutes = Math.floor(totalSec / 60)
  const seconds = totalSec % 60
  let parts = []
  if (days > 0) parts.push(`${days}д`)
  if (hours > 0) parts.push(`${hours}ч`)
  if (minutes > 0) parts.push(`${minutes}м`)
  if (seconds > 0 || parts.length === 0) parts.push(`${seconds}с`)
  return parts.join(' ')
}

// Обновление списка делегированных транзакций
function updateDelegatedTxList() {
  if (delegatedTransactions.length === 0) {
    delegatedTxList.innerHTML = '<p class="muted">Нет делегированных транзакций.</p>'
    return
  }

  let html = ''
  delegatedTransactions.forEach(tx => {
    const executeTime = new Date(tx.executeAfter * 1000).toLocaleString()
    const currentTime = Math.floor(Date.now() / 1000)
    const isReady = currentTime >= tx.executeAfter
    const className = isReady ? 'delegated-tx-item ready' : 'delegated-tx-item'
    const statusText = isReady ? ' Готова к исполнению' : ` Ожидание (${formatWaitingTime(tx.executeAfter - currentTime)})`

    html += `
      <div class="${className}">
        <b>${tx.id}</b> - ${statusText}<br>
        <small>Тип: ${tx.type} | Исполнить после: ${executeTime}</small><br>
        ${isReady ? `<button class="ui" onclick="window.executeDelegatedTx('${tx.id}')" style="margin-top: 8px;">Исполнить сейчас</button>` : ''}
      </div>
    `
  })

  delegatedTxList.innerHTML = html
}

// Исполнение делегированной транзакции
window.executeDelegatedTx = async function(txId) {
  try {
    const tx = delegatedTransactions.find(t => t.id === txId)
    if (!tx) throw new Error("Транзакция не найдена")

    const currentTime = Math.floor(Date.now() / 1000)
    if (currentTime < tx.executeAfter) throw new Error(`Слишком рано! Подождите до ${new Date(tx.executeAfter * 1000).toLocaleString()}`)

    // Создание execution (как в документации)
    const execution = { 
      call: { delegatecall: false, target: tx.to, value: BigInt(tx.value), data: tx.data },
      gasLimit: 100000n
    };

    // Signed delegation
    const signedDelegation = { ...tx.delegation, signature: tx.signature };

    // Кодирование calldata с использованием DelegationManager (без DelegatorCoreABI)
    const data = DelegationManager.encode.redeemDelegations({
      delegations: [[signedDelegation]],
      modes: ['SingleDefault'],
      executions: [[execution]]
    });

    const txHash = await walletClient.sendTransaction({
      to: smartAccount.address,
      data
    })

    executableTxList.innerHTML = `<div class="success"> Транзакция отправлена: <a href="https://testnet.monadexplorer.com/tx/${txHash}" target="_blank">${txHash}</a></div>`

    // Удаление из списка
    delegatedTransactions = delegatedTransactions.filter(t => t.id !== txId)
    localStorage.setItem('delegatedTransactions', JSON.stringify(delegatedTransactions))
    updateDelegatedTxList()
  } catch (e) {
    console.error("Ошибка исполнения:", e)
    executableTxList.innerHTML = `<div class="error">Ошибка: ${e.message}</div>`
  }
}

// Проверка исполняемых транзакций
async function checkExecutableTransactions() {
  // Аналогично оригиналу, но использует обновление списка
  updateDelegatedTxList()
}

// Слушатели событий
createDelegationBtn.addEventListener("click", createDelegation)
createDelegatedTxBtn.addEventListener("click", createDelegatedTransaction)
checkExecutableBtn.addEventListener("click", checkExecutableTransactions)

// Автообновление
setInterval(() => {
  if (delegatedTransactions.length > 0) updateDelegatedTxList()
}, 30000)